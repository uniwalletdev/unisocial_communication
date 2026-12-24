import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config.js";
import { prisma } from "../src/lib/prisma.js";
import { isPublicAddress, safeDownload } from "../src/lib/safe-download.js";
import { trustedWebOrigin } from "../src/lib/origins.js";
import { reserveAiPosts } from "../src/modules/billing/access.js";
import { upsertConnectedProfiles } from "../src/modules/social/service.js";
import { closeQueues, getRedis } from "../src/modules/publishing/queue.js";
import { bearer, testApp } from "./helpers.js";

const WH = "whsec_test";
let app: FastifyInstance;
let admin: string;
let mails: { to: string[]; subject: string; text: string }[] = [];
let calls: { method: string; path: string; form: URLSearchParams }[] = [];
let mailDown = false;
const subs: Record<string, any> = {};
const original = { ...config };

const sub = (id: string, tenantId: string, over = {}) => (subs[id] = {
  id, customer: `cus_${tenantId}`, status: "trialing", trial_end: Math.floor(Date.now() / 1000) + 7 * 86400, cancel_at: null, cancel_at_period_end: false,
  current_period_end: Math.floor(Date.now() / 1000) + 7 * 86400, metadata: { tenantId, plan: "STARTER" }, items: { data: [{ id: "si_1", price: { product: "prod_1" } }] }, ...over,
});

const post = (url: string, payload?: object, token?: string) =>
  app.inject({ method: "POST", url, ...(payload ? { payload } : {}), headers: { origin: "http://web.test", ...(token ? bearer(token) : {}) }, remoteAddress: `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
const get = (url: string, token?: string) => app.inject({ method: "GET", url, headers: token ? bearer(token) : {} });
const webhook = (type: string, id: string, secret = WH, t = Math.floor(Date.now() / 1000)) => {
  const payload = JSON.stringify({ type, data: { object: { id } } });
  const v1 = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  return app.inject({ method: "POST", url: "/v1/webhooks/billing", payload, headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` } });
};
const form = (email: string, extra = {}) => ({ businessName: "Bola Kitchen", name: "Bola", email, password: "correct-horse", acceptTerms: true, ...extra });
const linkIn = (text: string) => text.match(/https?:\/\/\S+/)![0];

async function signUp(email: string) {
  await post("/v1/auth/signup", form(email));
  const res = await post("/v1/auth/signup/confirm", { token: linkIn(mails.at(-1)!.text).split("/confirm/")[1] });
  return { token: res.json().token as string, id: res.json().tenantId as string, status: res.statusCode };
}

beforeAll(async () => {
  Object.assign(config, { SIGNUP_MODE: "open", RESEND_API_KEY: "re_x", EMAIL_FROM: "hi@test", STRIPE_BILLING_SECRET_KEY: "sk_test", STRIPE_BILLING_WEBHOOK_SECRET: WH });
  await getRedis().flushdb();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.host === "api.resend.com") {
      if (mailDown) return new Response("{}", { status: 500 });
      mails.push(JSON.parse(String(init!.body)));
      return Response.json({ id: "m" });
    }
    if (url.host !== "api.stripe.com") throw new Error(`unexpected call to ${url.host}`);
    const path = url.pathname.replace("/v1", "");
    const f = new URLSearchParams(String(init?.body ?? ""));
    calls.push({ method: init!.method!, path, form: f });
    const id = path.split("/")[2]!;
    if (path === "/checkout/sessions") return Response.json({ url: "https://checkout.stripe.com/x" });
    if (path === "/billing_portal/sessions") return Response.json({ url: "https://billing.stripe.com/x" });
    if (path.startsWith("/checkout/sessions/")) return Response.json({ client_reference_id: "someone-else", subscription: "sub_x" });
    if (init!.method === "DELETE") return Response.json({ ...subs[id], status: "canceled" });
    if (init!.method === "POST") {
      if (f.has("metadata[plan]")) subs[id].metadata.plan = f.get("metadata[plan]");
      if (f.has("cancel_at_period_end")) subs[id].cancel_at_period_end = f.get("cancel_at_period_end") === "true";
    }
    return Response.json(subs[id]);
  });
  app = await testApp();
  await app.ready();
  const a = await prisma.user.create({ data: { email: "admin@saas.test", name: "Admin", passwordHash: "x", platformRole: "ADMIN" } });
  admin = app.jwt.sign({ sub: a.id, role: "ADMIN" });
});
beforeEach(() => { mails = []; calls = []; mailDown = false; });

afterAll(async () => {
  vi.restoreAllMocks();
  Object.assign(config, original);
  for (const k of ["RESEND_API_KEY", "EMAIL_FROM", "STRIPE_BILLING_SECRET_KEY", "STRIPE_BILLING_WEBHOOK_SECRET"] as const) config[k] = original[k];
  await prisma.auditLog.deleteMany();
  await prisma.tenant.deleteMany();
  await prisma.user.deleteMany();
  await app.close();
  await closeQueues();
  await prisma.$disconnect();
});

describe("signing up", () => {
  it("needs the email confirmed, then gives them only their own business", async () => {
    const first = await post("/v1/auth/signup", form("bola@saas.test"));
    expect(first.json()).toEqual({ checkEmail: true });
    expect(await prisma.user.count({ where: { email: "bola@saas.test" } })).toBe(0);
    const token = linkIn(mails[0]!.text).split("/confirm/")[1]!;
    const done = await post("/v1/auth/signup/confirm", { token });
    expect(done.statusCode).toBe(200);
    expect((await post("/v1/auth/signup/confirm", { token })).statusCode).toBe(400);
    const list = (await get("/v1/tenants", done.json().token)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ billingStatus: "NONE", name: "Bola Kitchen" });
    const other = await signUp("other@saas.test");
    expect((await get(`/v1/tenants/${list[0].id}`, other.token)).statusCode).toBe(404);
    expect((await post("/v1/invites", undefined, other.token)).statusCode).toBe(403);
  });

  it("doesn't reveal who already has an account", async () => {
    const res = await post("/v1/auth/signup", form("bola@saas.test"));
    expect(res.json()).toEqual({ checkEmail: true });
    await getRedis().del("once:signup-mail:bola@saas.test");
    const again = await post("/v1/auth/signup", form("bola@saas.test"));
    expect(again.json()).toEqual({ checkEmail: true });
    expect(mails[0]!.subject).toContain("already have");
    expect((await post("/v1/auth/forgot", { email: "nobody@saas.test" })).json()).toEqual({ ok: true });
  });

  it("falls back to invite-only until email and Stripe are set up, and an invite works once", async () => {
    config.RESEND_API_KEY = undefined;
    try {
      expect((await get("/v1/auth/signup")).json()).toEqual({ mode: "invite", allowed: false });
      expect((await post("/v1/auth/signup", form("c@saas.test"))).statusCode).toBe(403);
      const invite = new URL((await post("/v1/invites", undefined, admin)).json().url).searchParams.get("invite")!;
      const ok = await post("/v1/auth/signup", form("c@saas.test", { invite }));
      expect(ok.json().token).toBeTruthy();
      expect((await post("/v1/auth/signup", form("d@saas.test", { invite }))).statusCode).toBe(400);
    } finally { config.RESEND_API_KEY = "re_x"; }
  });

  it("resets a password, signs out old sessions and cancels older reset links", async () => {
    const u = await signUp("reset@saas.test");
    const ask = async () => {
      const user = await prisma.user.findUniqueOrThrow({ where: { email: "reset@saas.test" } });
      await getRedis().del(`once:reset-mail:${user.id}`);
      const n = mails.length;
      await post("/v1/auth/forgot", { email: "reset@saas.test" });
      await vi.waitFor(() => expect(mails.length).toBe(n + 1));
      return linkIn(mails.at(-1)!.text).split("/reset/")[1]!;
    };
    const older = await ask();
    const newer = await ask();
    await new Promise((r) => setTimeout(r, 1100));
    expect((await post("/v1/auth/reset", { token: newer, password: "new-password-1" })).statusCode).toBe(200);
    expect((await post("/v1/auth/reset", { token: older, password: "attacker-pass" })).statusCode).toBe(400);
    expect((await get("/v1/auth/me", u.token)).statusCode).toBe(401);
    expect((await post("/v1/auth/login", { email: "reset@saas.test", password: "new-password-1" })).statusCode).toBe(200);
  });

  it("never emails links to a shared-domain look-alike", () => {
    const before = config.CORS_ORIGINS;
    config.CORS_ORIGINS = "http://app.test,https://*.vercel.app";
    expect(trustedWebOrigin("https://evil.vercel.app")).toBe("http://web.test");
    expect(trustedWebOrigin("http://app.test")).toBe("http://app.test");
    config.CORS_ORIGINS = before;
  });
});

describe("plans and payment", () => {
  let u: Awaited<ReturnType<typeof signUp>>;
  const billing = async () => (await get(`/v1/tenants/${u.id}/billing`, u.token)).json();
  beforeAll(async () => { u = await signUp("pay@saas.test"); });

  it("asks for a card before connecting an account", async () => {
    const res = await post(`/v1/tenants/${u.id}/social-accounts/connect`, { platform: "INSTAGRAM" }, u.token);
    expect(res.statusCode).toBe(402);
    expect(res.json().message).toContain("7 free days");
    expect((await post(`/v1/tenants/${u.id}/connect-link`, undefined, u.token)).statusCode).toBe(402);
  });

  it("opens a 7-day trial checkout that always takes a card and states the price", async () => {
    const res = await post(`/v1/tenants/${u.id}/billing/checkout`, { plan: "STARTER" }, u.token);
    expect(res.json().url).toContain("stripe.com");
    const f = calls[0]!.form;
    expect(f.get("payment_method_collection")).toBe("always");
    expect(f.get("subscription_data[trial_period_days]")).toBe("7");
    expect(f.get("line_items[0][price_data][unit_amount]")).toBe("1500");
    expect(f.get("custom_text[submit][message]")).toContain("free for 7 days, then £15 a month");
  });

  it("rejects forged, stale and someone else's payment messages", async () => {
    sub("sub_1", u.id);
    expect((await webhook("customer.subscription.created", "sub_1", "whsec_wrong")).statusCode).toBe(401);
    expect((await webhook("customer.subscription.created", "sub_1", WH, 1000)).statusCode).toBe(401);
    expect((await post(`/v1/tenants/${u.id}/billing/confirm`, { sessionId: "cs_test_1" }, u.token)).statusCode).toBe(404);
    expect((await billing()).status).toBe("NONE");
  });

  it("starts the trial, unlocks connecting and keeps to the account limit", async () => {
    expect((await webhook("customer.subscription.created", "sub_1")).statusCode).toBe(200);
    expect(await billing()).toMatchObject({ status: "TRIALING", plan: "STARTER", trialUsed: true, ai: { used: 0, limit: 20 } });
    expect((await post(`/v1/tenants/${u.id}/connect-link`, undefined, u.token)).statusCode).toBe(200);
    const p = (n: number) => ({ platform: "FACEBOOK" as const, externalId: `p${n}`, handle: `P${n}`, tokens: { accessToken: "t" } });
    await upsertConnectedProfiles(u.id, [p(1), p(2), p(3)]);
    await expect(upsertConnectedProfiles(u.id, [p(4)])).rejects.toThrow("allows 3 social accounts");
    await upsertConnectedProfiles(u.id, [p(1)]); // reconnecting is fine
    const t = (await get(`/v1/tenants/${u.id}`, u.token)).json();
    expect(t).not.toHaveProperty("stripeCustomerId");
  });

  it("reminds the owner once before the first charge, and retries if the email fails", async () => {
    mailDown = true;
    expect((await webhook("customer.subscription.trial_will_end", "sub_1")).statusCode).toBe(502);
    mailDown = false;
    await webhook("customer.subscription.trial_will_end", "sub_1");
    await webhook("customer.subscription.trial_will_end", "sub_1");
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toMatch(/£15 a month/);
  });

  it("changes plan, cancels and resumes", async () => {
    await post(`/v1/tenants/${u.id}/billing/plan`, { plan: "GROWTH" }, u.token);
    expect((await billing()).plan).toBe("GROWTH");
    await post(`/v1/tenants/${u.id}/billing/cancel`, {}, u.token);
    expect((await billing()).endsAt).toBeTruthy();
    await post(`/v1/tenants/${u.id}/billing/cancel`, { resume: true }, u.token);
    expect((await billing()).endsAt).toBeNull();
  });

  it("stops a second subscription paid by accident", async () => {
    sub("sub_2", u.id);
    await webhook("customer.subscription.created", "sub_2");
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/subscriptions/sub_2")).toBe(true);
    expect((await prisma.tenant.findUniqueOrThrow({ where: { id: u.id } })).stripeSubscriptionId).toBe("sub_1");
  });

  it("locks publishing when it ends, and gives no second free trial", async () => {
    subs.sub_1.status = "canceled";
    await webhook("customer.subscription.deleted", "sub_1");
    expect((await billing()).status).toBe("CANCELED");
    expect((await post(`/v1/tenants/${u.id}/social-accounts/connect`, { platform: "INSTAGRAM" }, u.token)).statusCode).toBe(402);
    await post(`/v1/tenants/${u.id}/billing/checkout`, { plan: "PRO" }, u.token);
    expect(calls.at(-1)!.form.has("subscription_data[trial_period_days]")).toBe(false);
  });

  it("doesn't let customers change their own plan or billing for free", async () => {
    for (const payload of [{ plan: "PRO" }, { complimentary: true }]) {
      const res = await app.inject({ method: "PATCH", url: `/v1/tenants/${u.id}`, payload, headers: bearer(u.token) });
      expect(res.statusCode).toBe(403);
    }
  });
});

describe("back office", () => {
  it("shows the platform team money, trials and problems, and nobody else", async () => {
    const u = await signUp("office@saas.test");
    expect((await get("/v1/admin/overview", u.token)).statusCode).toBe(403);
    sub("sub_9", u.id, { status: "active", trial_end: null, metadata: { tenantId: u.id, plan: "GROWTH" } });
    await webhook("customer.subscription.created", "sub_9");
    const o = (await get("/v1/admin/overview", admin)).json();
    expect(o.totals).toMatchObject({ paying: 1, monthlyIncomeMinor: 2900, cancelled: 1 });
    expect(o.customers.find((c: { id: string }) => c.id === u.id)).toMatchObject({ billing: "ACTIVE", owner: { email: "office@saas.test" }, ai: { used: 0, limit: 60 } });
    expect(JSON.stringify(o)).not.toContain("cus_");
  });
});

describe("limits", () => {
  it("counts AI posts correctly when requests arrive together, and gives them back on failure", async () => {
    const t = { id: "limit-test", billingStatus: "NONE" as const, plan: "GROWTH" as const, trialUsed: false };
    const undo = await reserveAiPosts(t, 3);
    await undo();
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => reserveAiPosts(t, 1)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    await expect(reserveAiPosts({ ...t, billingStatus: null }, 500)).resolves.toBeTypeOf("function");
  });

  it("only downloads media from public web addresses", async () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.20.1.1", "192.168.0.1", "::1", "fd12::1", "fe80::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::"]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    expect(isPublicAddress("8.8.8.8") && isPublicAddress("2606:4700::1111")).toBe(true);
    for (const link of ["http://example.com/a.mp4", "https://127.0.0.1/a.mp4", "https://[::1]/a.mp4", "https://localhost/a.mp4", "https://2130706433/a.mp4"]) {
      await expect(safeDownload(link, { maxBytes: 10 }), link).rejects.toThrow();
    }
  });
});
