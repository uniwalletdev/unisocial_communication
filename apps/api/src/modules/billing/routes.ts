import type { FastifyPluginAsync } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { notFound } from "../../lib/errors.js";
import { trustedWebOrigin } from "../../lib/origins.js";
import { FREE_AI_POSTS, PAID_PLANS, PLAN_MODULES, TRIAL_AI_POSTS, TRIAL_DAYS, type PaidPlan } from "../../lib/plans.js";
import { prisma } from "../../lib/prisma.js";
import { tenantContext } from "../../plugins/auth.js";
import { aiUsage } from "./access.js";
import { cancelPlan, changePlan, openPortal, sendTrialReminder, startCheckout, syncSubscription } from "./service.js";
import { billingConfigured, stripe, webhookSignatureOk } from "./stripe.js";

const Params = z.object({ tenantId: z.string() });
const PlanBody = z.object({ plan: z.enum(Object.keys(PAID_PLANS) as [PaidPlan, ...PaidPlan[]]) });
const isoOrNull = (d: Date | null) => d?.toISOString() ?? null;

export const billingRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/v1/public/plans", async () => ({
    currency: "GBP", trialDays: TRIAL_DAYS, freeAiPosts: FREE_AI_POSTS, trialAiPosts: TRIAL_AI_POSTS,
    plans: Object.entries(PAID_PLANS).map(([id, p]) => ({ id, ...p, modules: PLAN_MODULES[id as PaidPlan] })),
  }));

  app.get("/v1/tenants/:tenantId/billing", { preHandler: app.authenticate, schema: { params: Params } }, async (req) => {
    const { tenant: t } = await tenantContext(req, req.params.tenantId);
    return {
      status: t.billingStatus, plan: t.plan, trialUsed: t.trialUsed, trialEndsAt: isoOrNull(t.trialEndsAt), endsAt: isoOrNull(t.billingEndsAt),
      ai: await aiUsage(t), available: billingConfigured(),
    };
  });

  app.post("/v1/tenants/:tenantId/billing/checkout", { preHandler: app.authenticate, schema: { params: Params, body: PlanBody } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER" });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    return startCheckout(ctx.tenant, user.email, req.body.plan, trustedWebOrigin(req.headers.origin));
  });

  /** Back from Stripe: read the result now rather than waiting for Stripe's message. */
  app.post("/v1/tenants/:tenantId/billing/confirm", {
    preHandler: app.authenticate, schema: { params: Params, body: z.object({ sessionId: z.string().regex(/^cs_[A-Za-z0-9_]+$/) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER" });
    const s = await stripe<{ client_reference_id: string | null; subscription: string | null }>("GET", `/checkout/sessions/${req.body.sessionId}`);
    if (s.client_reference_id !== ctx.tenant.id) throw notFound("Payment");
    if (s.subscription) await syncSubscription(s.subscription);
    return { ok: true };
  });

  app.post("/v1/tenants/:tenantId/billing/plan", { preHandler: app.authenticate, schema: { params: Params, body: PlanBody } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER" });
    await changePlan(ctx.tenant, req.body.plan);
    return { ok: true };
  });

  app.post("/v1/tenants/:tenantId/billing/cancel", {
    preHandler: app.authenticate, schema: { params: Params, body: z.object({ resume: z.boolean().default(false) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER" });
    await cancelPlan(ctx.tenant, req.body.resume);
    return { ok: true };
  });

  app.post("/v1/tenants/:tenantId/billing/portal", { preHandler: app.authenticate, schema: { params: Params } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER" });
    return openPortal(ctx.tenant, trustedWebOrigin(req.headers.origin));
  });
};

/** Stripe → {API}/v1/webhooks/billing. An error makes Stripe try again later. */
export const billingWebhook: FastifyPluginAsync = async (app) => {
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  app.post("/v1/webhooks/billing", { config: { rateLimit: { max: 1000, timeWindow: "1 minute" } } }, async (req, reply) => {
    const raw = req.body as Buffer;
    if (!Buffer.isBuffer(raw) || !webhookSignatureOk(raw, String(req.headers["stripe-signature"] ?? ""))) return reply.status(401).send();
    const event = JSON.parse(raw.toString("utf8")) as { type: string; data: { object: { id: string } } };
    if (event.type === "customer.subscription.trial_will_end") await sendTrialReminder(event.data.object.id);
    else if (event.type.startsWith("customer.subscription.")) await syncSubscription(event.data.object.id);
    return { received: true };
  });
};
