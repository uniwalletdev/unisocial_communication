import type { SocialPlatform } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

type Counts = { clicks: number; whatsapp: number; checkouts: number; orders: number; revenueMinor: number };
const zero = (): Counts => ({ clicks: 0, whatsapp: 0, checkouts: 0, orders: 0, revenueMinor: 0 });

/**
 * The "which post made money" report: joins tracked-link events and orders
 * back to the content and platform that drove them.
 */
export async function tenantOverview(tenantId: string, days: number) {
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);
  const [events, jobs, links] = await Promise.all([
    prisma.trackingEvent.findMany({ where: { tenantId, createdAt: { gte: since } }, select: { type: true, linkId: true, valueMinor: true, createdAt: true } }),
    prisma.publishJob.findMany({
      where: { tenantId, status: "PUBLISHED", publishedAt: { gte: since } },
      select: {
        id: true, contentItemId: true, socialAccount: { select: { platform: true } },
        metrics: { orderBy: { capturedAt: "desc" }, take: 1 },
      },
    }),
    prisma.trackedLink.findMany({ where: { tenantId }, select: { id: true, platform: true, contentItemId: true, contentItem: { select: { title: true, type: true } } } }),
  ]);
  const linkById = new Map(links.map((l) => [l.id, l]));

  const totals = { ...zero(), storeViews: 0, productViews: 0, postsPublished: jobs.length, reach: 0, engagement: 0 };
  const byPlatform = new Map<SocialPlatform | "DIRECT", Counts & { posts: number; reach: number; engagement: number }>();
  const byContent = new Map<string, Counts & { title: string; type: string; reach: number; engagement: number }>();
  const daily = new Map<string, Counts>();

  const plat = (p: SocialPlatform | "DIRECT") => {
    if (!byPlatform.has(p)) byPlatform.set(p, { ...zero(), posts: 0, reach: 0, engagement: 0 });
    return byPlatform.get(p)!;
  };
  const content = (id: string, title: string, type: string) => {
    if (!byContent.has(id)) byContent.set(id, { ...zero(), title, type, reach: 0, engagement: 0 });
    return byContent.get(id)!;
  };

  for (const j of jobs) {
    const m = j.metrics[0];
    const reach = m?.reach ?? 0;
    const engagement = m ? m.likes + m.comments + m.shares + m.saves : 0;
    totals.reach += reach;
    totals.engagement += engagement;
    const p = plat(j.socialAccount.platform);
    p.posts++;
    p.reach += reach;
    p.engagement += engagement;
  }
  // per-content reach/engagement
  for (const j of jobs) {
    const link = links.find((l) => l.contentItemId === j.contentItemId);
    if (!link?.contentItem) continue;
    const c = content(j.contentItemId, link.contentItem.title, link.contentItem.type);
    const m = j.metrics[0];
    c.reach += m?.reach ?? 0;
    c.engagement += m ? m.likes + m.comments + m.shares + m.saves : 0;
  }

  for (const e of events) {
    const link = e.linkId ? linkById.get(e.linkId) : undefined;
    const buckets: Counts[] = [plat(link?.platform ?? "DIRECT")];
    if (link?.contentItemId && link.contentItem) buckets.push(content(link.contentItemId, link.contentItem.title, link.contentItem.type));
    const day = e.createdAt.toISOString().slice(0, 10);
    if (!daily.has(day)) daily.set(day, zero());
    buckets.push(daily.get(day)!, totals);
    for (const b of buckets) {
      switch (e.type) {
        case "LINK_CLICK": b.clicks++; break;
        case "WHATSAPP_CLICK": b.whatsapp++; break;
        case "CHECKOUT_START": b.checkouts++; break;
        case "ORDER_PAID": b.orders++; b.revenueMinor += e.valueMinor ?? 0; break;
      }
    }
    if (e.type === "STORE_VIEW") totals.storeViews++;
    if (e.type === "PRODUCT_VIEW") totals.productViews++;
  }

  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 3600 * 1000).toISOString().slice(0, 10);
    series.push({ date: d, ...(daily.get(d) ?? zero()) });
  }

  return {
    days,
    totals,
    funnel: [
      { step: "Link clicks", value: totals.clicks },
      { step: "WhatsApp chats", value: totals.whatsapp },
      { step: "Checkouts started", value: totals.checkouts },
      { step: "Paid orders", value: totals.orders },
    ],
    byPlatform: [...byPlatform.entries()].map(([platform, v]) => ({ platform, ...v })).sort((a, b) => b.revenueMinor - a.revenueMinor || b.clicks - a.clicks),
    topContent: [...byContent.entries()].map(([id, v]) => ({ id, ...v }))
      .sort((a, b) => b.revenueMinor - a.revenueMinor || b.orders - a.orders || b.clicks - a.clicks || b.engagement - a.engagement)
      .slice(0, 10),
    series,
  };
}

/** Best local posting hours by engagement – feeds the GROW recommendations. */
export async function bestPostingHours(tenantId: string, timeZone: string) {
  const jobs = await prisma.publishJob.findMany({
    where: { tenantId, status: "PUBLISHED", publishedAt: { not: null } },
    select: { publishedAt: true, socialAccount: { select: { platform: true } }, metrics: { orderBy: { capturedAt: "desc" }, take: 1 } },
    take: 500,
    orderBy: { publishedAt: "desc" },
  });
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hour12: false });
  const buckets = new Map<string, { total: number; n: number }>();
  for (const j of jobs) {
    const m = j.metrics[0];
    if (!m) continue;
    const key = `${j.socialAccount.platform}|${fmt.format(j.publishedAt!)}`;
    const b = buckets.get(key) ?? { total: 0, n: 0 };
    b.total += m.likes + m.comments * 3 + m.shares * 4 + m.saves * 4;
    b.n++;
    buckets.set(key, b);
  }
  const out: Record<string, { hour: string; avgScore: number; posts: number }[]> = {};
  for (const [key, b] of buckets) {
    const [platform, hour] = key.split("|") as [string, string];
    (out[platform] ??= []).push({ hour: `${hour}:00`, avgScore: Math.round(b.total / b.n), posts: b.n });
  }
  for (const k of Object.keys(out)) out[k]!.sort((a, b) => b.avgScore - a.avgScore);
  return out;
}
