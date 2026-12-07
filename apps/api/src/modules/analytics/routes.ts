import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { forbidden } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { isPlatformStaff, tenantContext } from "../../plugins/auth.js";
import { bestPostingHours, tenantOverview } from "./service.js";

export const analyticsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", app.authenticate);

  app.get("/v1/tenants/:tenantId/analytics/overview", {
    schema: { params: z.object({ tenantId: z.string() }), querystring: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { module: "REPORT" });
    return { currency: ctx.tenant.currency, ...(await tenantOverview(ctx.tenant.id, req.query.days)) };
  });

  app.get("/v1/tenants/:tenantId/analytics/best-times", { schema: { params: z.object({ tenantId: z.string() }) } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { module: "GROW" });
    return bestPostingHours(ctx.tenant.id, ctx.tenant.timezone);
  });

  /** Agency view: every client at a glance. */
  app.get("/v1/analytics/portfolio", {
    schema: { querystring: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }) },
  }, async (req) => {
    if (!isPlatformStaff(req.user)) throw forbidden();
    const since = new Date(Date.now() - req.query.days * 24 * 3600 * 1000);
    const tenants = await prisma.tenant.findMany({ where: { status: { not: "ARCHIVED" } }, orderBy: { name: "asc" } });
    const [events, published, pending, failed, expired] = await Promise.all([
      prisma.trackingEvent.groupBy({ by: ["tenantId", "type"], where: { createdAt: { gte: since } }, _count: true, _sum: { valueMinor: true } }),
      prisma.publishJob.groupBy({ by: ["tenantId"], where: { status: "PUBLISHED", publishedAt: { gte: since } }, _count: true }),
      prisma.contentItem.groupBy({ by: ["tenantId"], where: { status: "PENDING_APPROVAL" }, _count: true }),
      prisma.publishJob.groupBy({ by: ["tenantId"], where: { status: "FAILED", updatedAt: { gte: since } }, _count: true }),
      prisma.socialAccount.groupBy({ by: ["tenantId"], where: { status: { not: "CONNECTED" } }, _count: true }),
    ]);
    const count = (rows: { tenantId: string; _count: number }[], id: string) => rows.find((r) => r.tenantId === id)?._count ?? 0;
    return tenants.map((t) => {
      const ev = events.filter((e) => e.tenantId === t.id);
      const of = (type: string) => ev.find((e) => e.type === type);
      return {
        id: t.id, name: t.name, plan: t.plan, status: t.status, autopilotLevel: t.autopilotLevel, currency: t.currency,
        postsPublished: count(published, t.id),
        clicks: of("LINK_CLICK")?._count ?? 0,
        whatsapp: of("WHATSAPP_CLICK")?._count ?? 0,
        orders: of("ORDER_PAID")?._count ?? 0,
        revenueMinor: of("ORDER_PAID")?._sum.valueMinor ?? 0,
        // things the team should act on
        awaitingApproval: count(pending, t.id),
        failedPosts: count(failed, t.id),
        brokenConnections: count(expired, t.id),
      };
    });
  });
};
