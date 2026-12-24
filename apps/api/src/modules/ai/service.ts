import type { ContentType, SocialPlatform, Tenant } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { hasAccess, reserveAiPosts } from "../billing/access.js";
import { createContent, scheduleContent } from "../content/service.js";
import { getProvider } from "../social/providers/index.js";
import { PLATFORM_RULES } from "../social/platform-rules.js";
import { getGenerator, type GenerateRequest } from "./generator.js";

export interface GenerateOptions {
  goal: string;
  count: number;
  productIds?: string[];
  platforms?: SocialPlatform[];
  types?: ContentType[];
  notes?: string;
  campaignId?: string;
  /** Schedule approved items automatically at the AI's suggested times. */
  autoSchedule?: boolean;
}

/** Convert a local date + HH:MM in an IANA timezone to a UTC Date. */
export function zonedTime(dayOffset: number, hhmm: string, timeZone: string): Date {
  const [h, m] = (/^\d{1,2}:\d{2}$/.test(hhmm) ? hhmm : "10:00").split(":").map(Number) as [number, number];
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(now).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + dayOffset, h, m);
  // offset of the zone at that moment
  const tzDate = new Date(new Date(asUtc).toLocaleString("en-US", { timeZone }));
  const utcDate = new Date(new Date(asUtc).toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(asUtc - (tzDate.getTime() - utcDate.getTime()));
}

export async function generateForTenant(tenant: Tenant, userId: string | null, opts: GenerateOptions) {
  const [brand, products, accounts, top] = await Promise.all([
    prisma.brandProfile.findUnique({ where: { tenantId: tenant.id } }),
    prisma.product.findMany({
      where: { tenantId: tenant.id, active: true, ...(opts.productIds?.length ? { id: { in: opts.productIds } } : {}) },
      take: 20,
    }),
    prisma.socialAccount.findMany({ where: { tenantId: tenant.id, status: "CONNECTED" } }),
    topPerformingCaptions(tenant.id),
  ]);
  // Nothing connected yet: write for the two most people use, so they can still share the posts from their phone.
  const connected = [...new Set(accounts.map((a) => a.platform))];
  const platforms: SocialPlatform[] = opts.platforms?.length ? opts.platforms : connected.length ? connected : ["INSTAGRAM", "FACEBOOK"];

  const req: GenerateRequest = {
    brand: {
      name: tenant.name, industry: tenant.industry, country: tenant.country,
      description: brand?.description, audience: brand?.audience, toneOfVoice: brand?.toneOfVoice,
      keywords: brand?.keywords ?? [], bannedWords: brand?.bannedWords ?? [], hashtags: brand?.hashtags ?? [],
      whatsapp: Boolean(tenant.whatsappNumber),
    },
    products: products.map((p) => ({ name: p.name, description: p.description, priceMinor: p.priceMinor, currency: p.currency })),
    goal: opts.goal, count: opts.count, platforms, types: opts.types, notes: opts.notes, topPerformers: top,
  };
  const giveBack = await reserveAiPosts(tenant, opts.count);
  const plan = await getGenerator().generate(req).catch(async (e) => {
    await giveBack();
    throw e;
  });

  const created = [];
  for (const post of plan.posts.slice(0, opts.count)) {
    const product = post.productName ? products.find((p) => p.name.toLowerCase() === post.productName!.toLowerCase()) : undefined;
    const promoted = product ?? (products.length === 1 ? products[0] : undefined);
    const item = await createContent(tenant, userId, {
      type: post.type,
      title: post.title,
      caption: post.caption,
      hashtags: post.hashtags,
      reelScript: post.reelScript ? `${post.reelScript}\n\nMedia brief: ${post.mediaBrief}` : `Media brief: ${post.mediaBrief}`,
      productId: promoted?.id ?? null,
      mediaUrls: promoted?.imageUrls.slice(0, 1) ?? [],
      campaignId: opts.campaignId ?? null,
      variants: post.variants.filter((v) => platforms.includes(v.platform)),
    }, "AI");

    let scheduledAt: Date | null = null;
    if (opts.autoSchedule && hasAccess(tenant) && item.status === "APPROVED") {
      // Only accounts whose platform can take this post as-is (e.g. text posts skip TikTok).
      const eligible = accounts.filter((a) =>
        platforms.includes(a.platform) &&
        PLATFORM_RULES[a.platform].supports.includes(item.type) &&
        !getProvider(a.platform).validate({ type: item.type, title: item.title, caption: item.caption, mediaUrls: item.mediaUrls }),
      );
      if (eligible.length) {
        scheduledAt = zonedTime(Math.max(0, post.dayOffset), post.bestTimeLocal, tenant.timezone);
        if (scheduledAt.getTime() < Date.now()) scheduledAt = new Date(Date.now() + 15 * 60 * 1000);
        await scheduleContent(tenant, userId, item.id, eligible.map((a) => a.id), scheduledAt);
      }
    }
    created.push({ ...item, suggested: { dayOffset: post.dayOffset, time: post.bestTimeLocal }, scheduledAt });
  }
  return { strategy: plan.strategy, items: created };
}

/** Captions of the tenant's best posts by engagement – fed back into generation (GROW loop). */
export async function topPerformingCaptions(tenantId: string, take = 3): Promise<string[]> {
  const metrics = await prisma.postMetric.findMany({
    where: { publishJob: { tenantId } },
    orderBy: { capturedAt: "desc" },
    take: 200,
    include: { publishJob: { include: { contentItem: { select: { caption: true } } } } },
  });
  const best = new Map<string, number>();
  for (const m of metrics) {
    const score = m.likes + m.comments * 3 + m.shares * 4 + m.saves * 4;
    const cap = m.publishJob.contentItem.caption;
    best.set(cap, Math.max(best.get(cap) ?? 0, score));
  }
  return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, take).map(([c]) => c);
}

/**
 * GROW autopilot: keep each autopilot client's calendar topped up.
 * Runs periodically from the worker.
 */
export async function runAutopilot(opts: { horizonHours?: number; minUpcoming?: number; batch?: number } = {}) {
  const horizon = new Date(Date.now() + (opts.horizonHours ?? 72) * 3600 * 1000);
  const tenants = await prisma.tenant.findMany({
    where: { status: "ACTIVE", autopilotLevel: "AUTOPILOT", modules: { hasEvery: ["CREATE", "GROW", "PUBLISH"] } },
  });
  const results: { tenantId: string; generated: number; error?: string }[] = [];
  for (const t of tenants.filter(hasAccess)) {
    const upcoming = await prisma.publishJob.count({ where: { tenantId: t.id, status: "QUEUED", scheduledAt: { lte: horizon } } });
    if (upcoming >= (opts.minUpcoming ?? 3)) continue;
    try {
      const out = await generateForTenant(t, null, { goal: "Grow followers and drive product sales", count: opts.batch ?? 3, autoSchedule: true });
      results.push({ tenantId: t.id, generated: out.items.length });
    } catch (e) {
      results.push({ tenantId: t.id, generated: 0, error: (e as Error).message });
    }
  }
  return results;
}
