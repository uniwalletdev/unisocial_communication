import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { ContentStatus, ContentType, SocialPlatform } from "../../generated/prisma/enums.js";
import { config } from "../../config.js";
import { audit } from "../../lib/audit.js";
import { shortCode } from "../../lib/crypto.js";
import { badRequest } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { tenantContext } from "../../plugins/auth.js";
import { requireSubscription } from "../billing/access.js";
import { dequeuePublish } from "../publishing/queue.js";
import { assertEditable, createContent, loadContent, refreshContentStatus, scheduleContent } from "./service.js";

const TenantParams = z.object({ tenantId: z.string() });
const ItemParams = TenantParams.extend({ contentId: z.string() });

const Variant = z.object({ platform: z.enum(SocialPlatform), caption: z.string().min(1).max(63206), hashtags: z.array(z.string()).max(30).optional() });

const ContentBody = z.object({
  type: z.enum(ContentType).default("POST"),
  title: z.string().min(1).max(200),
  caption: z.string().min(1).max(63206),
  hashtags: z.array(z.string()).max(30).optional(),
  mediaUrls: z.array(z.url({ protocol: /^https?$/ })).max(10).optional(),
  reelScript: z.string().max(10000).nullable().optional(),
  productId: z.string().nullable().optional(),
  campaignId: z.string().nullable().optional(),
  variants: z.array(Variant).optional(),
});

export const contentRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", app.authenticate);

  app.get("/v1/tenants/:tenantId/content", {
    schema: {
      params: TenantParams,
      querystring: z.object({
        status: z.enum(ContentStatus).optional(),
        from: z.coerce.date().optional(),
        to: z.coerce.date().optional(),
        limit: z.coerce.number().min(1).max(200).default(100),
      }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    const { status, from, to, limit } = req.query;
    return prisma.contentItem.findMany({
      where: {
        tenantId: ctx.tenant.id,
        status,
        ...(from || to ? { publishJobs: { some: { scheduledAt: { gte: from, lte: to } } } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: {
        variants: true,
        product: { select: { id: true, name: true } },
        publishJobs: { select: { id: true, status: true, scheduledAt: true, externalUrl: true, error: true, socialAccount: { select: { platform: true, handle: true } } } },
      },
    });
  });

  app.post("/v1/tenants/:tenantId/content", { schema: { params: TenantParams, body: ContentBody } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER", module: "PUBLISH" });
    return createContent(ctx.tenant, ctx.userId, req.body, "MANUAL");
  });

  app.get("/v1/tenants/:tenantId/content/:contentId", { schema: { params: ItemParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    return loadContent(ctx.tenant.id, req.params.contentId);
  });

  app.patch("/v1/tenants/:tenantId/content/:contentId", {
    schema: { params: ItemParams, body: ContentBody.partial() },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const item = await loadContent(ctx.tenant.id, req.params.contentId);
    assertEditable(item);
    const { variants, ...rest } = req.body;
    // Any edit after approval sends it back for approval unless the client is on autopilot / manual.
    const needsReapproval = ["APPROVED", "SCHEDULED"].includes(item.status) && ctx.tenant.autopilotLevel === "ASSISTED";
    const updated = await prisma.$transaction(async (tx) => {
      if (variants) {
        await tx.contentVariant.deleteMany({ where: { contentItemId: item.id } });
        await tx.contentVariant.createMany({ data: variants.map((v) => ({ contentItemId: item.id, platform: v.platform, caption: v.caption, hashtags: v.hashtags ?? [] })) });
      }
      return tx.contentItem.update({
        where: { id: item.id },
        data: {
          ...rest,
          ...(item.status === "REJECTED" ? { status: "DRAFT", rejectReason: null } : {}),
          ...(needsReapproval ? { status: "PENDING_APPROVAL", approvedAt: null, approvedById: null } : {}),
        },
        include: { variants: true },
      });
    });
    if (needsReapproval) {
      const jobs = await prisma.publishJob.findMany({ where: { contentItemId: item.id, status: "QUEUED" } });
      for (const j of jobs) await dequeuePublish(j.id);
      await prisma.publishJob.updateMany({ where: { contentItemId: item.id, status: "QUEUED" }, data: { status: "CANCELLED" } });
    }
    await audit({ action: "content.update", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "ContentItem", entityId: item.id });
    return updated;
  });

  /** Draft → ready. In MANUAL / AUTOPILOT mode this approves directly; in ASSISTED it waits for the client. */
  app.post("/v1/tenants/:tenantId/content/:contentId/submit", { schema: { params: ItemParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const item = await loadContent(ctx.tenant.id, req.params.contentId);
    if (!["DRAFT", "REJECTED"].includes(item.status)) throw badRequest(`Only drafts can be submitted (current: ${item.status})`);
    const autoApprove = ctx.tenant.autopilotLevel !== "ASSISTED";
    const updated = await prisma.contentItem.update({
      where: { id: item.id },
      data: autoApprove
        ? { status: "APPROVED", approvedAt: new Date(), approvedById: ctx.userId, rejectReason: null }
        : { status: "PENDING_APPROVAL", rejectReason: null },
    });
    await audit({ action: "content.submit", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "ContentItem", entityId: item.id, data: { status: updated.status } });
    return updated;
  });

  /** The link to put in a post they share themselves, so its sales are counted. */
  app.post("/v1/tenants/:tenantId/content/:contentId/share-link", { schema: { params: ItemParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    const item = await loadContent(ctx.tenant.id, req.params.contentId);
    if (!item.productId) throw badRequest("This post isn't about something you sell");
    const found = await prisma.trackedLink.findFirst({ where: { tenantId: ctx.tenant.id, contentItemId: item.id, productId: item.productId, platform: null } });
    const link = found ?? (await prisma.trackedLink.create({ data: { tenantId: ctx.tenant.id, code: shortCode(), contentItemId: item.id, productId: item.productId } }));
    return { url: `${config.API_PUBLIC_URL}/l/${link.code}` };
  });

  /** They shared it from their own phone, so mark it as done. */
  app.post("/v1/tenants/:tenantId/content/:contentId/shared", { schema: { params: ItemParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "APPROVER" });
    const item = await loadContent(ctx.tenant.id, req.params.contentId);
    if (["SCHEDULED", "PUBLISHING"].includes(item.status)) throw badRequest("This post is already scheduled. Cancel that first.");
    const updated = await prisma.contentItem.update({ where: { id: item.id }, data: { status: "PUBLISHED", approvedAt: item.approvedAt ?? new Date(), approvedById: item.approvedById ?? ctx.userId } });
    await audit({ action: "content.shared", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "ContentItem", entityId: item.id });
    return updated;
  });

  app.post("/v1/tenants/:tenantId/content/:contentId/approve", { schema: { params: ItemParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "APPROVER" });
    const item = await loadContent(ctx.tenant.id, req.params.contentId);
    if (item.status !== "PENDING_APPROVAL") throw badRequest(`Only content awaiting approval can be approved (current: ${item.status})`);
    const updated = await prisma.contentItem.update({
      where: { id: item.id },
      data: { status: "APPROVED", approvedAt: new Date(), approvedById: ctx.userId },
    });
    await audit({ action: "content.approve", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "ContentItem", entityId: item.id });
    return updated;
  });

  app.post("/v1/tenants/:tenantId/content/:contentId/reject", {
    schema: { params: ItemParams, body: z.object({ reason: z.string().min(1).max(1000) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "APPROVER" });
    const item = await loadContent(ctx.tenant.id, req.params.contentId);
    if (!["PENDING_APPROVAL", "APPROVED"].includes(item.status)) throw badRequest(`Can't reject content in status ${item.status}`);
    const updated = await prisma.contentItem.update({ where: { id: item.id }, data: { status: "REJECTED", rejectReason: req.body.reason } });
    await audit({ action: "content.reject", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "ContentItem", entityId: item.id, data: { reason: req.body.reason } });
    return updated;
  });

  /** Schedule to accounts. Omit scheduledAt to publish now. */
  app.post("/v1/tenants/:tenantId/content/:contentId/schedule", {
    schema: {
      params: ItemParams,
      body: z.object({ accountIds: z.array(z.string()).min(1), scheduledAt: z.coerce.date().optional() }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER", module: "PUBLISH" });
    requireSubscription(ctx.tenant);
    const when = req.body.scheduledAt ?? new Date();
    if (when.getTime() < Date.now() - 60_000) throw badRequest("scheduledAt is in the past");
    const jobs = await scheduleContent(ctx.tenant, ctx.userId, req.params.contentId, req.body.accountIds, when);
    return { scheduled: jobs.length, jobs };
  });

  app.post("/v1/tenants/:tenantId/content/:contentId/cancel", { schema: { params: ItemParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const item = await loadContent(ctx.tenant.id, req.params.contentId);
    const queued = item.publishJobs.filter((j) => j.status === "QUEUED");
    for (const j of queued) await dequeuePublish(j.id);
    await prisma.publishJob.updateMany({ where: { id: { in: queued.map((j) => j.id) } }, data: { status: "CANCELLED" } });
    if (item.publishJobs.every((j) => j.status === "QUEUED" || j.status === "CANCELLED")) {
      await prisma.contentItem.update({ where: { id: item.id }, data: { status: "APPROVED" } });
    } else {
      await refreshContentStatus(item.id);
    }
    await audit({ action: "content.cancel", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "ContentItem", entityId: item.id });
    return { cancelled: queued.length };
  });

  app.delete("/v1/tenants/:tenantId/content/:contentId", { schema: { params: ItemParams } }, async (req, reply) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const item = await loadContent(ctx.tenant.id, req.params.contentId);
    if (item.publishJobs.some((j) => j.status === "PUBLISHED" || j.status === "PUBLISHING")) {
      throw badRequest("Published content can't be deleted here – it stays for reporting");
    }
    for (const j of item.publishJobs) await dequeuePublish(j.id);
    await prisma.contentItem.delete({ where: { id: item.id } });
    await audit({ action: "content.delete", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "ContentItem", entityId: item.id });
    return reply.status(204).send();
  });

  // Campaigns
  app.get("/v1/tenants/:tenantId/campaigns", { schema: { params: TenantParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    return prisma.campaign.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: { createdAt: "desc" }, include: { _count: { select: { contentItems: true } } } });
  });

  app.post("/v1/tenants/:tenantId/campaigns", {
    schema: {
      params: TenantParams,
      body: z.object({ name: z.string().min(1), goal: z.enum(["traffic", "sales", "followers", "awareness"]), startsAt: z.coerce.date().optional(), endsAt: z.coerce.date().optional() }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    return prisma.campaign.create({ data: { tenantId: ctx.tenant.id, ...req.body } });
  });
};
