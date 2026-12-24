import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { config } from "../../config.js";
import { forbidden } from "../../lib/errors.js";
import { mailConfigured } from "../../lib/mailer.js";
import { FREE_AI_POSTS, isPaidPlan, PAID_PLANS } from "../../lib/plans.js";
import { prisma } from "../../lib/prisma.js";
import { isPlatformStaff } from "../../plugins/auth.js";
import { signupMode } from "../auth/signup.js";
import { aiUsage } from "../billing/access.js";
import { billingConfigured } from "../billing/stripe.js";
import { getRedis } from "../publishing/queue.js";

/** The platform owner's view across every business. Staff only. */
export const adminRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/v1/admin/overview", { preHandler: app.authenticate }, async (req) => {
    if (!isPlatformStaff(req.user)) throw forbidden("Platform team only");
    const now = Date.now();
    const weekAgo = new Date(now - 7 * 24 * 3600 * 1000);
    const [tenants, failed, broken, published, freeAi] = await Promise.all([
      prisma.tenant.findMany({
        where: { status: { not: "ARCHIVED" } }, orderBy: { createdAt: "desc" },
        include: {
          memberships: { where: { role: "OWNER" }, take: 1, orderBy: { createdAt: "asc" }, include: { user: { select: { name: true, email: true } } } },
          _count: { select: { socialAccounts: true } },
        },
      }),
      prisma.publishJob.groupBy({ by: ["tenantId"], where: { status: "FAILED", updatedAt: { gte: weekAgo } }, _count: true }),
      prisma.socialAccount.groupBy({ by: ["tenantId"], where: { status: { not: "CONNECTED" } }, _count: true }),
      prisma.publishJob.groupBy({ by: ["tenantId"], where: { status: "PUBLISHED", publishedAt: { gte: weekAgo } }, _count: true }),
      getRedis().get(`ai-posts:all-free:${new Date().toISOString().slice(0, 10)}`),
    ]);
    const tally = (rows: { tenantId: string; _count: number }[]) => new Map(rows.map((r) => [r.tenantId, r._count]));
    const [f, b, p] = [tally(failed), tally(broken), tally(published)];
    const price = (plan: string) => (isPaidPlan(plan) ? PAID_PLANS[plan].priceMinor : 0);

    const customers = await Promise.all(tenants.map(async (t) => ({
      id: t.id, name: t.name, plan: t.plan, billing: t.billingStatus ?? "MANAGED", joinedAt: t.createdAt.toISOString(),
      trialEndsAt: t.trialEndsAt?.toISOString() ?? null, endsAt: t.billingEndsAt?.toISOString() ?? null,
      owner: t.memberships[0]?.user ?? null, accounts: t._count.socialAccounts, ai: await aiUsage(t),
      posted: p.get(t.id) ?? 0, failedPosts: f.get(t.id) ?? 0, brokenConnections: b.get(t.id) ?? 0,
    })));
    const count = (s: string) => customers.filter((c) => c.billing === s).length;
    const paying = tenants.filter((t) => t.billingStatus === "ACTIVE");
    return {
      totals: {
        newThisWeek: tenants.filter((t) => t.createdAt >= weekAgo).length,
        noCard: count("NONE"), trialing: count("TRIALING"), paying: paying.length, paymentFailed: count("PAST_DUE"),
        cancelled: count("CANCELED"), managed: count("MANAGED"),
        monthlyIncomeMinor: paying.filter((t) => !t.billingEndsAt).reduce((sum, t) => sum + price(t.plan), 0),
        postedThisWeek: [...p.values()].reduce((x, y) => x + y, 0), failedThisWeek: [...f.values()].reduce((x, y) => x + y, 0),
      },
      freeAiToday: { used: Number(freeAi ?? 0), limit: config.AI_FREE_DAILY_TOTAL, perPerson: FREE_AI_POSTS },
      setup: { signup: signupMode(), wantsOpen: config.SIGNUP_MODE === "open", email: mailConfigured(), payments: billingConfigured() },
      customers,
    };
  });
};
