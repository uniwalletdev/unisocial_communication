import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { addDays, todayIn } from "../src/modules/commerce/menu.js";
import { setGenerator, type GenerateRequest } from "../src/modules/ai/generator.js";
import { processPublishJob } from "../src/modules/publishing/processor.js";
import { closeQueues, getPublishQueue } from "../src/modules/publishing/queue.js";
import { instagramPayload, setChatTransport, whatsappPayload } from "../src/modules/chat/channels.js";
import { bearer, testApp } from "./helpers.js";

let app: FastifyInstance;
let adminToken: string;
let ownerToken: string;
let tenantId: string;
let accountId: string;
let productId: string;
let generatorCalls: GenerateRequest[] = [];

const runJob = (publishJobId: string, attemptsMade = 0) =>
  processPublishJob({ data: { publishJobId }, attemptsMade, opts: { attempts: 5 } });

beforeAll(async () => {
  app = await testApp();
  await getPublishQueue().obliterate({ force: true });
  setGenerator({
    async generate(req) {
      generatorCalls.push(req);
      return {
        strategy: "Lead with the bestseller, then social proof.",
        posts: Array.from({ length: req.count }, (_, i) => ({
          title: `AI post ${i + 1}`,
          type: "POST" as const,
          caption: `Fresh from ${req.brand.name}: post ${i + 1}. Tap to order!`,
          hashtags: ["lagosfashion", "ankara"],
          reelScript: null,
          mediaBrief: "Model wearing the dress outdoors",
          dayOffset: i,
          bestTimeLocal: "18:30",
          productName: req.products[0]?.name ?? null,
          variants: req.platforms.map((p) => ({ platform: p, caption: `[${p}] post ${i + 1}`, hashtags: ["ankara"] })),
        })),
      };
    },
  });
});

afterAll(async () => {
  await app.close();
  await closeQueues();
  await prisma.$disconnect();
});

describe("browser access (CORS)", () => {
  it("lets the portal send PATCH, PUT and DELETE, not just GET/POST", async () => {
    const res = await app.inject({
      method: "OPTIONS",
      url: "/v1/tenants/x",
      headers: { origin: "http://localhost:3000", "access-control-request-method": "PATCH" },
    });
    expect(res.statusCode).toBe(204);
    const allowed = String(res.headers["access-control-allow-methods"]);
    for (const m of ["PATCH", "PUT", "DELETE"]) expect(allowed).toContain(m);
  });
});

describe("platform setup & onboarding", () => {
  it("bootstraps the first admin exactly once", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/auth/bootstrap", payload: { email: "Admin@Agency.test", name: "Ada Admin", password: "supersecret1" } });
    expect(res.statusCode).toBe(200);
    adminToken = res.json().token;
    expect(res.json().user.platformRole).toBe("ADMIN");

    const basic = (v: string) => ({ authorization: `Basic ${Buffer.from(v).toString("base64")}` });
    const viaBasic = await app.inject({ method: "POST", url: "/v1/auth/token", headers: basic("admin@agency.test:supersecret1") });
    expect(viaBasic.statusCode).toBe(200);
    expect(viaBasic.json().user.platformRole).toBe("ADMIN");
    expect((await app.inject({ method: "POST", url: "/v1/auth/token", headers: basic("admin@agency.test:wrong") })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/v1/auth/token" })).statusCode).toBe(401);
    // Token in X-Auth-Token works even when Authorization carries something else.
    const me = await app.inject({ method: "GET", url: "/v1/auth/me", headers: { ...basic("x:y"), "x-auth-token": viaBasic.json().token } });
    expect(me.statusCode).toBe(200);

    const again = await app.inject({ method: "POST", url: "/v1/auth/bootstrap", payload: { email: "x@y.test", name: "X", password: "supersecret1" } });
    expect(again.statusCode).toBe(403);
  });

  it("rejects bad credentials and invalid payloads clearly", async () => {
    const bad = await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "admin@agency.test", password: "nope" } });
    expect(bad.statusCode).toBe(401);
    const invalid = await app.inject({ method: "POST", url: "/v1/tenants", headers: bearer(adminToken), payload: { name: "x" } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toBe("validation_error");
  });

  it("onboards a client with brand profile, plan modules and an owner login", async () => {
    const res = await app.inject({
      method: "POST", url: "/v1/tenants", headers: bearer(adminToken),
      payload: {
        name: "Adire Lagos Fashion",
        industry: "Fashion",
        country: "NG",
        currency: "NGN",
        timezone: "Africa/Lagos",
        plan: "GROWTH",
        autopilotLevel: "ASSISTED",
        whatsappNumber: "2348012345678",
        brand: { toneOfVoice: "warm, proud, playful", audience: "Young professionals in Lagos", bannedWords: ["cheap"], hashtags: ["#adirelagos"] },
        owner: { email: "owner@adire.test", name: "Bisi Owner", password: "ownerpass1" },
      },
    });
    expect(res.statusCode).toBe(200);
    const t = res.json();
    tenantId = t.id;
    expect(t.slug).toBe("adire-lagos-fashion");
    expect(t.modules.sort()).toEqual(["CREATE", "PUBLISH", "REPORT", "SELL"]);

    const login = await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "owner@adire.test", password: "ownerpass1" } });
    ownerToken = login.json().token;
    const me = await app.inject({ method: "GET", url: "/v1/auth/me", headers: bearer(ownerToken) });
    expect(me.json().memberships[0].role).toBe("OWNER");
  });

  it("enforces plan entitlements and role boundaries", async () => {
    const grow = await app.inject({ method: "PATCH", url: `/v1/tenants/${tenantId}`, headers: bearer(ownerToken), payload: { modules: ["PUBLISH", "GROW"] } });
    expect(grow.statusCode).toBe(400); // GROWTH plan doesn't include GROW
    const planChange = await app.inject({ method: "PATCH", url: `/v1/tenants/${tenantId}`, headers: bearer(ownerToken), payload: { plan: "PRO" } });
    expect(planChange.statusCode).toBe(403); // only platform staff change plans
    const onboard = await app.inject({ method: "POST", url: "/v1/tenants", headers: bearer(ownerToken), payload: { name: "Sneaky Co" } });
    expect(onboard.statusCode).toBe(403);
    const list = await app.inject({ method: "GET", url: "/v1/tenants", headers: bearer(ownerToken) });
    expect(list.json()).toHaveLength(1);
  });
});

describe("social connections", () => {
  it("connects an account through the OAuth flow and never exposes tokens", async () => {
    const start = await app.inject({
      method: "POST", url: `/v1/tenants/${tenantId}/social-accounts/connect`, headers: bearer(ownerToken),
      payload: { platform: "SANDBOX", redirectTo: `http://web.test/clients/${tenantId}/accounts` },
    });
    expect(start.statusCode).toBe(200);
    const consent = new URL(start.json().authorizationUrl);
    const authorize = await app.inject({ method: "GET", url: consent.pathname + consent.search });
    expect(authorize.statusCode).toBe(302);
    const callback = new URL(authorize.headers.location as string);
    const done = await app.inject({ method: "GET", url: callback.pathname + callback.search });
    expect(done.statusCode).toBe(302);
    expect(done.headers.location).toContain("connected=1");

    const accounts = await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/social-accounts`, headers: bearer(ownerToken) });
    expect(accounts.json()).toHaveLength(1);
    expect(accounts.json()[0]).not.toHaveProperty("accessTokenEnc");
    accountId = accounts.json()[0].id;
    const stored = await prisma.socialAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(stored.accessTokenEnc).toMatch(/^v1:/); // encrypted at rest
  });

  it("refuses to connect unconfigured platforms and replayed OAuth states", async () => {
    const tiktok = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/social-accounts/connect`, headers: bearer(ownerToken), payload: { platform: "TIKTOK" } });
    expect(tiktok.statusCode).toBe(400);
    const bogus = await app.inject({ method: "GET", url: "/v1/oauth/sandbox/callback?code=sandbox-x&state=nope" });
    expect(bogus.headers.location).toContain("error=");
  });
});

describe("content → approval → publishing", () => {
  let contentId: string;

  it("generates on-brand AI content that waits for client approval (ASSISTED)", async () => {
    const p = await app.inject({
      method: "POST", url: `/v1/tenants/${tenantId}/products`, headers: bearer(ownerToken),
      payload: { name: "Adire Maxi Dress", priceMinor: 4500000, description: "Hand-dyed adire maxi" },
    });
    productId = p.json().id;
    expect(p.json().currency).toBe("NGN");

    const res = await app.inject({
      method: "POST", url: `/v1/tenants/${tenantId}/ai/generate`, headers: bearer(ownerToken),
      payload: { goal: "Sell the new maxi dress", count: 2 },
    });
    expect(res.statusCode).toBe(200);
    const { items, strategy } = res.json();
    expect(strategy).toContain("bestseller");
    expect(items).toHaveLength(2);
    expect(items[0].status).toBe("PENDING_APPROVAL");
    expect(items[0].source).toBe("AI");
    expect(items[0].productId).toBe(productId);
    expect(items[0].variants[0].platform).toBe("SANDBOX");
    // brief carried brand + product context to the model
    expect(generatorCalls[0]!.brand.toneOfVoice).toBe("warm, proud, playful");
    expect(generatorCalls[0]!.brand.whatsapp).toBe(true);
    expect(generatorCalls[0]!.products[0]!.name).toBe("Adire Maxi Dress");
    contentId = items[0].id;
  });

  it("only lets approvers approve, and won't schedule unapproved content", async () => {
    await app.inject({
      method: "POST", url: `/v1/tenants/${tenantId}/members`, headers: bearer(ownerToken),
      payload: { email: "viewer@adire.test", name: "Vic Viewer", role: "VIEWER", password: "viewerpass1" },
    });
    const viewer = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "viewer@adire.test", password: "viewerpass1" } })).json().token;
    const denied = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/content/${contentId}/approve`, headers: bearer(viewer) });
    expect(denied.statusCode).toBe(403);

    const early = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/content/${contentId}/schedule`, headers: bearer(adminToken), payload: { accountIds: [accountId] } });
    expect(early.statusCode).toBe(400);

    const ok = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/content/${contentId}/approve`, headers: bearer(ownerToken) });
    expect(ok.json().status).toBe("APPROVED");
  });

  it("schedules to a queue and publishes with the tracked link in the caption", async () => {
    const when = new Date(Date.now() + 60 * 60 * 1000);
    const res = await app.inject({
      method: "POST", url: `/v1/tenants/${tenantId}/content/${contentId}/schedule`, headers: bearer(adminToken),
      payload: { accountIds: [accountId], scheduledAt: when.toISOString() },
    });
    expect(res.statusCode).toBe(200);
    const jobId = res.json().jobs[0].id;
    const queued = await getPublishQueue().getJob(jobId);
    expect(queued).toBeTruthy();
    expect(await queued!.isDelayed()).toBe(true);

    const result = await runJob(jobId);
    expect(result).toHaveProperty("externalPostId");
    const job = await prisma.publishJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe("PUBLISHED");
    expect(job.externalUrl).toContain("/sandbox/posts/");
    const item = await prisma.contentItem.findUniqueOrThrow({ where: { id: contentId } });
    expect(item.status).toBe("PUBLISHED");
    const link = await prisma.trackedLink.findFirstOrThrow({ where: { contentItemId: contentId } });
    expect(link.platform).toBe("SANDBOX");
  });

  it("fails permanently on hard errors and retries temporary ones", async () => {
    const mk = async (caption: string) => {
      const c = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/content`, headers: bearer(adminToken), payload: { title: caption, caption } });
      const id = c.json().id;
      expect(c.json().status).toBe("DRAFT");
      const sub = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/content/${id}/submit`, headers: bearer(adminToken) });
      expect(sub.json().status).toBe("PENDING_APPROVAL"); // ASSISTED → client approves
      await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/content/${id}/approve`, headers: bearer(ownerToken) });
      const s = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/content/${id}/schedule`, headers: bearer(adminToken), payload: { accountIds: [accountId] } });
      return { id, jobId: s.json().jobs[0].id as string };
    };

    const hard = await mk("This will break #fail");
    await expect(runJob(hard.jobId)).rejects.toThrow(/permanent failure/);
    expect((await prisma.publishJob.findUniqueOrThrow({ where: { id: hard.jobId } })).status).toBe("FAILED");
    expect((await prisma.contentItem.findUniqueOrThrow({ where: { id: hard.id } })).status).toBe("FAILED");

    const flaky = await mk("Temporary blip #flaky");
    await expect(runJob(flaky.jobId, 0)).rejects.toThrow(/temporary outage/);
    expect((await prisma.publishJob.findUniqueOrThrow({ where: { id: flaky.jobId } })).status).toBe("QUEUED");
    await expect(runJob(flaky.jobId, 4)).rejects.toThrow(); // last attempt
    expect((await prisma.publishJob.findUniqueOrThrow({ where: { id: flaky.jobId } })).status).toBe("FAILED");
  });

  it("refreshes expiring tokens before publishing", async () => {
    await prisma.socialAccount.update({ where: { id: accountId }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
    const c = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/content`, headers: bearer(adminToken), payload: { title: "Refresh", caption: "Token refresh check" } });
    await prisma.contentItem.update({ where: { id: c.json().id }, data: { status: "APPROVED" } });
    const s = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/content/${c.json().id}/schedule`, headers: bearer(adminToken), payload: { accountIds: [accountId] } });
    await runJob(s.json().jobs[0].id);
    const acc = await prisma.socialAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(acc.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(acc.status).toBe("CONNECTED");
  });
});

describe("social → sales", () => {
  let code: string;

  it("tracks the click from a post to the storefront", async () => {
    const link = await prisma.trackedLink.findFirstOrThrow({ where: { tenantId, productId } });
    code = link.code;
    const res = await app.inject({ method: "GET", url: `/l/${code}` });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`http://web.test/s/adire-lagos-fashion/p/${productId}?ref=${code}`);

    const store = await app.inject({ method: "GET", url: "/v1/public/stores/adire-lagos-fashion" });
    expect(store.json().products[0].price).toMatch(/45,000/);
    expect(store.json().whatsappEnabled).toBe(true);
  });

  it("hands off to WhatsApp with a pre-filled message and ref code, then records the sale", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/public/stores/adire-lagos-fashion/whatsapp", payload: { productId, quantity: 2, ref: code } });
    const url = new URL(res.json().url);
    expect(url.host).toBe("wa.me");
    expect(url.pathname).toBe("/2348012345678");
    expect(url.searchParams.get("text")).toContain("2 × Adire Maxi Dress");
    expect(url.searchParams.get("text")).toContain(`Ref: ${code}`);

    const order = await app.inject({
      method: "POST", url: `/v1/tenants/${tenantId}/orders`, headers: bearer(adminToken),
      payload: { productId, quantity: 2, channel: "WHATSAPP", refCode: code, customerName: "Tolu" },
    });
    expect(order.json().status).toBe("PAID");
    expect(order.json().amountMinor).toBe(9000000);
  });

  it("checks out on the merchant's own Paystack account and confirms payment", async () => {
    await app.inject({ method: "PUT", url: `/v1/tenants/${tenantId}/payment-accounts/PAYSTACK`, headers: bearer(ownerToken), payload: { secretKey: "sk_test_merchant_123" } });

    const realFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "https://api.paystack.co/transaction/initialize") {
        const body = JSON.parse(String(init!.body));
        expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer sk_test_merchant_123");
        expect(body.amount).toBe(4500000);
        return new Response(JSON.stringify({ status: true, data: { authorization_url: "https://checkout.paystack.com/abc" } }));
      }
      if (url.startsWith("https://api.paystack.co/transaction/verify/")) {
        return new Response(JSON.stringify({ status: true, data: { status: "success", amount: 4500000, currency: "NGN" } }));
      }
      return realFetch(input, init);
    });

    const res = await app.inject({
      method: "POST", url: "/v1/public/stores/adire-lagos-fashion/checkout",
      payload: { productId, customer: { name: "Kemi", email: "kemi@example.test" }, ref: code },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().checkoutUrl).toBe("https://checkout.paystack.com/abc");
    const orderId = res.json().orderId;

    const status = await app.inject({ method: "GET", url: `/v1/public/stores/adire-lagos-fashion/orders/${orderId}` });
    expect(status.json().status).toBe("PAID");
    fetchSpy.mockRestore();

    // the webhook path is idempotent and signature-checked
    const payload = JSON.stringify({ event: "charge.success", data: { reference: orderId, amount: 4500000 } });
    const badSig = await app.inject({ method: "POST", url: `/v1/webhooks/paystack/${tenantId}`, headers: { "content-type": "application/json", "x-paystack-signature": "00" }, payload });
    expect(badSig.statusCode).toBe(401);
    const sig = createHmac("sha512", "sk_test_merchant_123").update(payload).digest("hex");
    const good = await app.inject({ method: "POST", url: `/v1/webhooks/paystack/${tenantId}`, headers: { "content-type": "application/json", "x-paystack-signature": sig }, payload });
    expect(good.statusCode).toBe(200);
    expect(await prisma.trackingEvent.count({ where: { tenantId, type: "ORDER_PAID" } })).toBe(2);
  });

  it("reports which post and platform made the money", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/analytics/overview?days=7`, headers: bearer(ownerToken) });
    expect(res.statusCode).toBe(200);
    const r = res.json();
    expect(r.totals.clicks).toBe(1);
    expect(r.totals.whatsapp).toBe(1);
    expect(r.totals.checkouts).toBe(1);
    expect(r.totals.orders).toBe(2);
    expect(r.totals.revenueMinor).toBe(13500000);
    expect(r.byPlatform[0].platform).toBe("SANDBOX");
    expect(r.topContent[0].title).toBe("AI post 1");
    expect(r.topContent[0].revenueMinor).toBe(13500000);

    const portfolio = await app.inject({ method: "GET", url: "/v1/analytics/portfolio", headers: bearer(adminToken) });
    const row = portfolio.json().find((t: { id: string }) => t.id === tenantId);
    expect(row.orders).toBe(2);
    expect(row.failedPosts).toBe(2);
    const forbidden = await app.inject({ method: "GET", url: "/v1/analytics/portfolio", headers: bearer(ownerToken) });
    expect(forbidden.statusCode).toBe(403);
  });
});

describe("autopilot & isolation", () => {
  it("auto-approves on autopilot but holds back content that breaks brand rules", async () => {
    const t = await app.inject({
      method: "POST", url: "/v1/tenants", headers: bearer(adminToken),
      payload: { name: "Mama Put Kitchen", plan: "PRO", autopilotLevel: "AUTOPILOT", brand: { bannedWords: ["cheap"] }, owner: { email: "chef@kitchen.test", name: "Chef", password: "chefpass12" } },
    });
    const id = t.json().id;
    const clean = await app.inject({ method: "POST", url: `/v1/tenants/${id}/content`, headers: bearer(adminToken), payload: { title: "Menu", caption: "Jollof Friday is here!" } });
    expect(clean.json().status).toBe("APPROVED");
    const risky = await app.inject({ method: "POST", url: `/v1/tenants/${id}/content`, headers: bearer(adminToken), payload: { title: "Deal", caption: "So CHEAP today" } });
    expect(risky.json().status).toBe("PENDING_APPROVAL");
    expect(risky.json().brandViolations).toEqual(["cheap"]);

    // the other client's owner can't see this tenant's data
    const otherOwner = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "chef@kitchen.test", password: "chefpass12" } })).json().token;
    const peek = await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/content`, headers: bearer(otherOwner) });
    expect(peek.statusCode).toBe(404);
  });
});

describe("catering menu & WhatsApp basket orders", () => {
  let token: string;
  let tenantId: string;
  const slug = "test-kitchen-catering";
  let jollofId: string;

  beforeAll(async () => {
    token = adminToken;
    const t = await app.inject({
      method: "POST", url: "/v1/tenants", headers: bearer(token),
      payload: { name: "Test Kitchen Catering", currency: "GBP", country: "GB", timezone: "Europe/London", plan: "GROWTH", whatsappNumber: "447700900123" },
    });
    expect(t.statusCode).toBe(200);
    tenantId = t.json().id;
  });
  let chopsId: string;

  it("imports a menu with sizes, servings and allergens, updating by name", async () => {
    const products = [
      { name: "Jollof Rice", category: "Rice", options: [{ label: "4L", serves: "5–7", priceMinor: 2500 }, { label: "12L", serves: "15–20", priceMinor: 6500 }], allergens: [] },
      { name: "Small Chops Box", category: "Party Packs", priceMinor: 1500, allergens: ["Gluten", "Egg"] },
    ];
    const res = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/products/import`, headers: bearer(token), payload: { products } });
    expect(res.json()).toEqual({ created: 2, updated: 0 });
    const again = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/products/import`, headers: bearer(token), payload: { products } });
    expect(again.json()).toEqual({ created: 0, updated: 2 });

    const list = (await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/products`, headers: bearer(token) })).json();
    jollofId = list.find((p: { name: string }) => p.name === "Jollof Rice").id;
    chopsId = list.find((p: { name: string }) => p.name === "Small Chops Box").id;
    expect(list.find((p: { id: string }) => p.id === jollofId).priceMinor).toBe(2500); // "from" price
  });

  it("applies ordering rules and shows the menu by size on the storefront", async () => {
    const put = await app.inject({
      method: "PUT", url: `/v1/tenants/${tenantId}/store-settings`, headers: bearer(token),
      payload: { askEventDetails: true, minNoticeDays: 3, maxOrdersPerDay: 1, depositPercent: 50, minOrderMinor: 2000, deliveryInfo: "Kent & SE London" },
    });
    expect(put.statusCode).toBe(200);
    await app.inject({ method: "PATCH", url: `/v1/tenants/${tenantId}`, headers: bearer(token), payload: { modules: ["PUBLISH", "REPORT", "SELL"] } });

    const store = (await app.inject({ method: "GET", url: `/v1/public/stores/${slug}` })).json();
    const jollof = store.products.find((p: { id: string }) => p.id === jollofId);
    expect(jollof.price).toBe("From £25.00");
    expect(jollof.options.map((o: { price: string }) => o.price)).toEqual(["£25.00", "£65.00"]);
    expect(store.ordering.earliestDate).toBe(addDays(todayIn("Europe/London"), 3));
    expect(store.ordering.minOrder).toBe("£20.00");
  });

  const date = () => addDays(todayIn("Europe/London"), 10);
  const order = (over: Record<string, unknown> = {}) => app.inject({
    method: "POST", url: `/v1/public/stores/${slug}/orders`,
    payload: {
      items: [{ productId: jollofId, option: "12L", quantity: 2 }, { productId: chopsId, quantity: 3 }],
      customer: { name: "Ada", phone: "07700 900456" }, eventDate: date(), guests: 40, fulfilment: "DELIVERY", postcode: "me15 6aa", notes: "No pepper in one tray",
      ...over,
    },
  });

  it("rejects orders that break the rules, priced on the server", async () => {
    expect((await order({ items: [{ productId: jollofId, quantity: 1 }] })).json().message).toMatch(/Choose a size/);
    expect((await order({ eventDate: addDays(todayIn("Europe/London"), 1) })).json().message).toMatch(/3 days' notice/);
    expect((await order({ fulfilment: "DELIVERY", postcode: undefined })).json().message).toMatch(/postcode/);
    expect((await order({ items: [{ productId: chopsId, quantity: 1 }] })).json().message).toMatch(/minimum order/);
  });

  it("saves the basket and opens WhatsApp with the whole order written out", async () => {
    const res = await order();
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe("£175.00");
    const text = decodeURIComponent(body.url.split("text=")[1]);
    expect(body.url).toContain("wa.me/447700900123");
    expect(text).toContain("• 2 × Jollof Rice (12L) – £130.00");
    expect(text).toContain("• 3 × Small Chops Box – £45.00");
    expect(text).toContain("Guests: 40");
    expect(text).toContain("Delivery – ME15 6AA");
    expect(text).toContain(`Order ref: ${body.ref}`);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: body.orderId } });
    expect(saved).toMatchObject({ stage: "NEW", status: "PENDING", amountMinor: 17500, guests: 40, channel: "WHATSAPP" });
  });

  it("marks the date full once capacity is reached", async () => {
    const res = await order();
    expect(res.json().message).toMatch(/fully booked/);
    const store = (await app.inject({ method: "GET", url: `/v1/public/stores/${slug}` })).json();
    expect(store.ordering.fullDates).toContain(date());
  });

  it("moves the order through the kitchen and adds it up on the prep list", async () => {
    const [o] = (await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/orders`, headers: bearer(token) })).json();
    const upd = await app.inject({ method: "PATCH", url: `/v1/tenants/${tenantId}/orders/${o.id}`, headers: bearer(token), payload: { stage: "DEPOSIT_PAID", depositMinor: 8750 } });
    expect(upd.json()).toMatchObject({ stage: "DEPOSIT_PAID", depositMinor: 8750 });

    const prep = (await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/prep-list?days=14`, headers: bearer(token) })).json();
    expect(prep.items).toEqual([
      { name: "Jollof Rice", option: "12L", quantity: 2, confirmedQuantity: 2 },
      { name: "Small Chops Box", option: null, quantity: 3, confirmedQuantity: 3 },
    ]);
    expect(prep.days).toEqual([{ date: date(), orders: 1, guests: 40 }]);

    await app.inject({ method: "PATCH", url: `/v1/tenants/${tenantId}/orders/${o.id}`, headers: bearer(token), payload: { stage: "CANCELLED" } });
    const after = (await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/prep-list?days=14`, headers: bearer(token) })).json();
    expect(after.items).toEqual([]);
    const store = (await app.inject({ method: "GET", url: `/v1/public/stores/${slug}` })).json();
    expect(store.ordering.fullDates).not.toContain(date());
  });
});

describe("ordering inside WhatsApp & Instagram chats", () => {
  let tenantId: string;
  let jollofId: string;
  const sent: Array<{ channel: string; to: string; reply: { text: string; choices?: Array<{ id: string; title: string }> } }> = [];
  const day = () => addDays(todayIn("Europe/London"), 20);
  const [dd, mm] = [() => day().slice(8, 10), () => day().slice(5, 7)];

  beforeAll(async () => {
    setChatTransport({
      async send(conn, to, reply) { sent.push({ channel: conn.channel, to, reply }); },
      async profile() { return { name: "Ngozi Okafor", username: "ngozi" }; },
    });
    const t = await app.inject({
      method: "POST", url: "/v1/tenants", headers: bearer(adminToken),
      payload: { name: "Chat Kitchen", currency: "GBP", country: "GB", timezone: "Europe/London", plan: "GROWTH", whatsappNumber: "447700900222" },
    });
    tenantId = t.json().id;
    await app.inject({ method: "PATCH", url: `/v1/tenants/${tenantId}`, headers: bearer(adminToken), payload: { modules: ["PUBLISH", "REPORT", "SELL"] } });
    await app.inject({
      method: "POST", url: `/v1/tenants/${tenantId}/products/import`, headers: bearer(adminToken),
      payload: { products: [
        { name: "Jollof Rice", category: "Rice", options: [{ label: "4L", serves: "5–7", priceMinor: 2500 }, { label: "12L", serves: "15–20", priceMinor: 6500 }] },
        { name: "Small Chops Box", category: "Party Packs", priceMinor: 1500, allergens: ["Gluten"] },
      ] },
    });
    const list = (await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/products`, headers: bearer(adminToken) })).json();
    jollofId = list.find((p: { name: string }) => p.name === "Jollof Rice").id;
    await app.inject({
      method: "PUT", url: `/v1/tenants/${tenantId}/store-settings`, headers: bearer(adminToken),
      payload: { askEventDetails: true, minNoticeDays: 3, depositPercent: 50, minOrderMinor: 2000 },
    });
  });
  afterAll(() => setChatTransport(null));

  const tryChat = async (session: string | undefined, input: { text?: string; choiceId?: string }, channel = "WHATSAPP") => {
    const res = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/chat/try`, headers: bearer(adminToken), payload: { session, channel, ...input } });
    expect(res.statusCode).toBe(200);
    return res.json() as { session: string; replies: Array<{ text: string; choices?: Array<{ id: string; title: string }> }>; orderId: string | null; orderRef: string | null };
  };
  const last = (r: Awaited<ReturnType<typeof tryChat>>) => r.replies[r.replies.length - 1]!;
  const ids = (r: Awaited<ReturnType<typeof tryChat>>) => last(r).choices?.map((c) => c.id) ?? [];

  it("takes a whole order in the chat: menu → size → quantity → date → delivery → confirm", async () => {
    let r = await tryChat(undefined, { text: "Hello" });
    const s = r.session;
    expect(last(r).text).toMatch(/Welcome to \*Chat Kitchen\*/);
    expect(last(r).text).toMatch(/3 days ahead/);
    r = await tryChat(s, { choiceId: "menu" });
    expect(last(r).choices!.map((c) => c.title)).toEqual(["Rice", "Party Packs"]);
    r = await tryChat(s, { text: "1" }); // numbers pick from what was offered
    expect(ids(r)[0]).toBe(`dish:${jollofId}`);
    r = await tryChat(s, { text: "Jollof Rice" });
    expect(last(r).text).toMatch(/Which size/);
    expect(last(r).choices![1]).toMatchObject({ title: "12L", description: "Serves 15–20 · £65.00" });
    r = await tryChat(s, { choiceId: "size:1" });
    r = await tryChat(s, { text: "2 please" });
    expect(last(r).text).toMatch(/Added ✅ 2 × Jollof Rice \(12L\) – £130\.00/);
    r = await tryChat(s, { choiceId: "checkout" });
    expect(last(r).text).toMatch(/What date/);
    r = await tryChat(s, { text: "tomorrow" });
    expect(last(r).text).toMatch(/at least 3 days' notice/);
    r = await tryChat(s, { text: "next week sometime" });
    expect(last(r).text).toMatch(/didn't catch that date/);
    r = await tryChat(s, { text: `${dd()}/${mm()}` });
    expect(last(r).text).toMatch(/how many guests/);
    r = await tryChat(s, { text: "about 40" });
    expect(ids(r)).toEqual(["deliv", "collect"]);
    r = await tryChat(s, { choiceId: "deliv" });
    r = await tryChat(s, { text: "not a postcode" });
    expect(last(r).text).toMatch(/doesn't look like a postcode/);
    r = await tryChat(s, { text: "me15 6aa" });
    expect(ids(r)).toEqual(["usename"]);
    r = await tryChat(s, { choiceId: "usename" });
    expect(last(r).text).toMatch(/Anything else/); // WhatsApp already gives us the phone number
    r = await tryChat(s, { text: "Mild please" });
    expect(last(r).text).toMatch(/Total: \*£130\.00\*/);
    expect(last(r).text).toMatch(/Delivery – ME15 6AA/);
    r = await tryChat(s, { choiceId: "confirm" });
    expect(r.orderRef).toBeTruthy();
    expect(last(r).text).toMatch(new RegExp(`Order ref: \\*${r.orderRef}\\*`));
    expect(last(r).text).toMatch(/50% deposit \(£65\.00\)/);

    const order = await prisma.order.findUniqueOrThrow({ where: { id: r.orderId! } });
    expect(order).toMatchObject({ channel: "WHATSAPP", amountMinor: 13000, guests: 40, fulfilment: "DELIVERY", postcode: "ME15 6AA", customerName: "Test Customer", customerPhone: "+447700900000" });
    expect(order.eventDate!.toISOString().slice(0, 10)).toBe(day());
    expect(order.notes).toMatch(/Mild please\nOrdered in WhatsApp chat/);
    expect(order.conversationId).toBeTruthy();
  });

  it("asks Instagram customers for a phone number, enforces the minimum, and hands over to a person", async () => {
    let r = await tryChat(undefined, { text: "hi" }, "INSTAGRAM");
    const s = r.session;
    await tryChat(s, { choiceId: "dish:" + jollofId }, "INSTAGRAM");
    r = await tryChat(s, { choiceId: "size:0" }, "INSTAGRAM");
    r = await tryChat(s, { choiceId: "qty:1" }, "INSTAGRAM");
    r = await tryChat(s, { choiceId: "checkout" }, "INSTAGRAM");
    expect(last(r).text).toMatch(/date/); // £25 is over the £20 minimum
    r = await tryChat(s, { text: "basket" }, "INSTAGRAM"); // commands work mid-question
    expect(last(r).text).toMatch(/Your order/);
    r = await tryChat(s, { choiceId: "checkout" }, "INSTAGRAM");
    for (const step of [`${dd()}/${mm()}`, "30"]) r = await tryChat(s, { text: step }, "INSTAGRAM");
    r = await tryChat(s, { choiceId: "collect" }, "INSTAGRAM");
    r = await tryChat(s, { text: "Bisi Ade" }, "INSTAGRAM");
    expect(last(r).text).toMatch(/phone number/);
    r = await tryChat(s, { text: "07700 900999" }, "INSTAGRAM");
    r = await tryChat(s, { choiceId: "nonotes" }, "INSTAGRAM");
    r = await tryChat(s, { choiceId: "confirm" }, "INSTAGRAM");
    const order = await prisma.order.findUniqueOrThrow({ where: { id: r.orderId! } });
    expect(order).toMatchObject({ channel: "DM", customerName: "Bisi Ade", customerPhone: "07700900999", fulfilment: "COLLECTION", postcode: null });

    r = await tryChat(s, { text: "person" }, "INSTAGRAM");
    expect(last(r).text).toMatch(/Someone from Chat Kitchen will reply/);
    r = await tryChat(s, { text: "are you there?" }, "INSTAGRAM");
    expect(r.replies).toEqual([]); // assistant stays quiet while a person takes over
    r = await tryChat(s, { text: "menu" }, "INSTAGRAM");
    expect(last(r).text).toMatch(/section/);
  });

  const sign = (body: string) => `sha256=${createHmac("sha256", "test-meta-app-secret").update(body).digest("hex")}`;
  const hook = (payload: unknown, signature?: string) => {
    const body = JSON.stringify(payload);
    return app.inject({ method: "POST", url: "/v1/webhooks/meta", headers: { "content-type": "application/json", "x-hub-signature-256": signature ?? sign(body) }, payload: body });
  };
  const waText = (id: string, text: string | null, pick?: { id: string; title: string }) => ({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { phone_number_id: "1098765432101" },
      contacts: [{ wa_id: "447700900555", profile: { name: "Funmi" } }],
      messages: [pick
        ? { from: "447700900555", id, type: "interactive", interactive: { type: "list_reply", list_reply: pick } }
        : { from: "447700900555", id, type: "text", text: { body: text } }],
    } }] }],
  });

  it("answers real WhatsApp messages through Meta's webhook, once per message", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=12345" })).body).toBe("12345");
    expect((await app.inject({ method: "GET", url: "/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1" })).statusCode).toBe(403);

    const connect = await app.inject({
      method: "PUT", url: `/v1/tenants/${tenantId}/chat/connections/WHATSAPP`, headers: bearer(adminToken),
      payload: { externalId: "1098765432101", handle: "+44 7700 900222", accessToken: "EAAG-test-token-1234567890" },
    });
    expect(connect.statusCode).toBe(200);
    expect(connect.json().accessTokenEnc).toBeUndefined();
    const info = (await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/chat/connections`, headers: bearer(adminToken) })).json();
    expect(info.webhook.url).toBe("http://api.test/v1/webhooks/meta");
    expect(info.links.whatsapp).toBe("https://wa.me/447700900222?text=Menu");

    expect((await hook(waText("wamid.1", "hi"), "sha256=bad")).statusCode).toBe(401);
    sent.length = 0;
    expect((await hook(waText("wamid.1", "hi"))).statusCode).toBe(200);
    await hook(waText("wamid.1", "hi")); // Meta retry – ignored
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ channel: "WHATSAPP", to: "447700900555" });
    expect(sent[0]!.reply.text).toMatch(/Hi Funmi!/);
    expect(whatsappPayload("447700900555", sent[0]!.reply)).toMatchObject({ type: "interactive", interactive: { type: "button" } });

    await hook(waText("wamid.2", null, { id: "menu", title: "See the menu" }));
    const menu = whatsappPayload("447700900555", sent[1]!.reply) as { interactive: { type: string; action: { sections: Array<{ rows: Array<{ title: string }> }> } } };
    expect(menu.interactive.type).toBe("list");
    expect(menu.interactive.action.sections[0]!.rows.map((r) => r.title)).toEqual(["Rice", "Party Packs"]);

    const inbox = (await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/chat/conversations`, headers: bearer(adminToken) })).json();
    expect(inbox).toHaveLength(1); // "Try the chat" sessions stay out of the inbox
    expect(inbox[0]).toMatchObject({ customerName: "Funmi", customerPhone: "+447700900555", unread: 2, botPaused: false });
    const thread = (await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/chat/conversations/${inbox[0].id}`, headers: bearer(adminToken) })).json();
    expect(thread.messages.map((m: { author: string }) => m.author)).toEqual(["CUSTOMER", "BOT", "CUSTOMER", "BOT"]);

    const reply = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/chat/conversations/${inbox[0].id}/messages`, headers: bearer(adminToken), payload: { text: "Hi Funmi, Amaka here 😊" } });
    expect(reply.statusCode).toBe(200);
    expect(sent[sent.length - 1]!.reply.text).toBe("Hi Funmi, Amaka here 😊");
    const before = sent.length;
    await hook(waText("wamid.3", "thank you!"));
    expect(sent).toHaveLength(before); // staff is talking – the assistant waits
  });

  it("answers Instagram DMs with quick replies and ignores its own echoes", async () => {
    await app.inject({
      method: "PUT", url: `/v1/tenants/${tenantId}/chat/connections/INSTAGRAM`, headers: bearer(adminToken),
      payload: { externalId: "17841400000000001", handle: "@chatkitchen", accessToken: "IGAA-test-token-1234567890" },
    });
    const ig = (messaging: unknown[]) => ({ object: "instagram", entry: [{ id: "17841400000000001", time: Date.now(), messaging }] });
    sent.length = 0;
    await hook(ig([{ sender: { id: "17841400000000001" }, recipient: { id: "999" }, message: { mid: "echo1", text: "hello", is_echo: true } }]));
    expect(sent).toHaveLength(0);
    await hook(ig([{ sender: { id: "5550001" }, recipient: { id: "17841400000000001" }, message: { mid: "m1", text: "Hi" } }]));
    expect(sent[0]!.reply.text).toMatch(/Hi Ngozi!/); // name looked up from Instagram
    await hook(ig([{ sender: { id: "5550001" }, recipient: { id: "17841400000000001" }, message: { mid: "m2", text: "See the menu", quick_reply: { payload: "menu" } } }]));
    const payload = instagramPayload("5550001", sent[1]!.reply) as { message: { text: string; quick_replies: Array<{ title: string; payload: string }> } };
    expect(payload.message.quick_replies.map((q) => q.payload)).toEqual(["cat:0", "cat:1"]);
    expect(payload.message.text).toMatch(/1\. Rice – 1 dishes/);
    expect(payload.message.text).not.toMatch(/\*/);
    const links = (await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/chat/connections`, headers: bearer(adminToken) })).json().links;
    expect(links.instagram).toBe("https://ig.me/m/chatkitchen");
  });
});
