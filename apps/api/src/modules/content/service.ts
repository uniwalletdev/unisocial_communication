import type { ContentItem, ContentSource, ContentStatus, ContentType, SocialPlatform, Tenant } from "../../generated/prisma/client.js";
import { audit } from "../../lib/audit.js";
import { shortCode } from "../../lib/crypto.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { enqueuePublish } from "../publishing/queue.js";
import { getProvider } from "../social/providers/index.js";
import { PLATFORM_RULES } from "../social/platform-rules.js";

export interface ContentInput {
  type: ContentType;
  title: string;
  caption: string;
  hashtags?: string[];
  mediaUrls?: string[];
  reelScript?: string | null;
  productId?: string | null;
  campaignId?: string | null;
  variants?: { platform: SocialPlatform; caption: string; hashtags?: string[] }[];
}

/**
 * Initial status by who made the content and the client's autopilot level:
 *  - AUTOPILOT: approved straight away (within brand rules)
 *  - ASSISTED:  AI/platform drafts wait for client approval
 *  - MANUAL:    client-made content starts as a draft they submit themselves
 */
export function initialStatus(tenant: Tenant, source: ContentSource): ContentStatus {
  if (tenant.autopilotLevel === "AUTOPILOT") return "APPROVED";
  if (source === "AI") return "PENDING_APPROVAL";
  return "DRAFT";
}

/** Checks a caption against the brand's banned words. */
export async function brandViolations(tenantId: string, text: string): Promise<string[]> {
  const brand = await prisma.brandProfile.findUnique({ where: { tenantId } });
  if (!brand?.bannedWords.length) return [];
  const lower = text.toLowerCase();
  return brand.bannedWords.filter((w) => w && lower.includes(w.toLowerCase()));
}

export async function createContent(tenant: Tenant, userId: string | null, input: ContentInput, source: ContentSource) {
  if (input.productId) {
    const product = await prisma.product.findFirst({ where: { id: input.productId, tenantId: tenant.id } });
    if (!product) throw notFound("Product");
  }
  if (input.campaignId) {
    const c = await prisma.campaign.findFirst({ where: { id: input.campaignId, tenantId: tenant.id } });
    if (!c) throw notFound("Campaign");
  }
  let status = initialStatus(tenant, source);
  const violations = await brandViolations(tenant.id, [input.caption, ...(input.variants ?? []).map((v) => v.caption)].join("\n"));
  // Autopilot never auto-approves content that breaks brand rules.
  if (violations.length && status === "APPROVED") status = "PENDING_APPROVAL";

  const item = await prisma.contentItem.create({
    data: {
      tenantId: tenant.id,
      type: input.type,
      title: input.title,
      caption: input.caption,
      hashtags: input.hashtags ?? [],
      mediaUrls: input.mediaUrls ?? [],
      reelScript: input.reelScript ?? null,
      productId: input.productId ?? null,
      campaignId: input.campaignId ?? null,
      source,
      status,
      createdById: userId,
      approvedAt: status === "APPROVED" ? new Date() : null,
      variants: input.variants?.length
        ? { create: input.variants.map((v) => ({ platform: v.platform, caption: v.caption, hashtags: v.hashtags ?? [] })) }
        : undefined,
    },
    include: { variants: true },
  });
  await audit({ action: "content.create", tenantId: tenant.id, userId, entity: "ContentItem", entityId: item.id, data: { source, status, violations } });
  return { ...item, brandViolations: violations };
}

const EDITABLE: ContentStatus[] = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED", "SCHEDULED", "FAILED"];

export async function loadContent(tenantId: string, id: string) {
  const item = await prisma.contentItem.findFirst({
    where: { id, tenantId },
    include: {
      variants: true,
      product: true,
      publishJobs: { include: { socialAccount: { select: { id: true, platform: true, handle: true } } }, orderBy: { scheduledAt: "asc" } },
    },
  });
  if (!item) throw notFound("Content");
  return item;
}

export function assertEditable(item: ContentItem) {
  if (!EDITABLE.includes(item.status)) throw badRequest(`Content in status ${item.status} can't be edited`);
}

/** Get or create the tracked short link used for this content on a platform. */
export async function trackedLinkFor(tenantId: string, contentItemId: string, productId: string | null, platform: SocialPlatform) {
  const existing = await prisma.trackedLink.findFirst({ where: { tenantId, contentItemId, platform } });
  if (existing) return existing;
  return prisma.trackedLink.create({ data: { tenantId, contentItemId, productId, platform, code: shortCode() } });
}

/**
 * Schedule approved content to a set of connected accounts.
 * Validates each platform's requirements up front so problems show before posting time.
 */
export async function scheduleContent(tenant: Tenant, userId: string | null, contentId: string, accountIds: string[], scheduledAt: Date) {
  const item = await loadContent(tenant.id, contentId);
  if (!["APPROVED", "SCHEDULED", "PARTIALLY_PUBLISHED", "FAILED"].includes(item.status)) {
    throw badRequest(`Content must be approved before scheduling (current: ${item.status})`);
  }
  const accounts = await prisma.socialAccount.findMany({ where: { id: { in: accountIds }, tenantId: tenant.id } });
  if (accounts.length !== new Set(accountIds).size) throw notFound("One or more social accounts");

  const problems: string[] = [];
  for (const acc of accounts) {
    if (acc.status !== "CONNECTED") problems.push(`${acc.platform} ${acc.handle}: connection is ${acc.status} – reconnect it`);
    const rules = PLATFORM_RULES[acc.platform];
    if (!rules.supports.includes(item.type)) problems.push(`${acc.platform} doesn't support ${item.type}`);
    const err = getProvider(acc.platform).validate({ type: item.type, title: item.title, caption: item.caption, mediaUrls: item.mediaUrls });
    if (err) problems.push(`${acc.platform}: ${err}`);
  }
  if (problems.length) throw badRequest("Content can't be scheduled to every selected account", problems);

  const jobs = [];
  for (const acc of accounts) {
    const job = await prisma.publishJob.upsert({
      where: { contentItemId_socialAccountId: { contentItemId: item.id, socialAccountId: acc.id } },
      create: { tenantId: tenant.id, contentItemId: item.id, socialAccountId: acc.id, scheduledAt },
      update: { scheduledAt, status: "QUEUED", error: null, attempts: 0 },
    });
    if (job.status === "PUBLISHED") continue;
    if (item.productId) await trackedLinkFor(tenant.id, item.id, item.productId, acc.platform);
    await enqueuePublish(job.id, scheduledAt);
    jobs.push(job);
  }
  await prisma.contentItem.update({ where: { id: item.id }, data: { status: "SCHEDULED" } });
  await audit({ action: "content.schedule", tenantId: tenant.id, userId, entity: "ContentItem", entityId: item.id, data: { accountIds, scheduledAt: scheduledAt.toISOString() } });
  return jobs;
}

/** Recompute a content item's status from its publish jobs. */
export async function refreshContentStatus(contentItemId: string) {
  const jobs = await prisma.publishJob.findMany({ where: { contentItemId, status: { not: "CANCELLED" } } });
  if (!jobs.length) return;
  const published = jobs.filter((j) => j.status === "PUBLISHED").length;
  const failed = jobs.filter((j) => j.status === "FAILED").length;
  const pending = jobs.length - published - failed;
  let status: ContentStatus;
  if (pending > 0) status = jobs.some((j) => j.status === "PUBLISHING") ? "PUBLISHING" : "SCHEDULED";
  else if (published === jobs.length) status = "PUBLISHED";
  else if (published > 0) status = "PARTIALLY_PUBLISHED";
  else status = "FAILED";
  await prisma.contentItem.update({ where: { id: contentItemId }, data: { status } });
}
