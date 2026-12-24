import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config.js";
import { decrypt } from "../src/lib/crypto.js";
import { prisma } from "../src/lib/prisma.js";
import { setAsk } from "../src/modules/ai/ask.js";
import { metaTransport } from "../src/modules/chat/channels.js";
import { closeQueues, getRedis } from "../src/modules/publishing/queue.js";
import { bearer, testApp } from "./helpers.js";

let app: FastifyInstance;
let shop: string, rival: string, free: string;
let owner: string, outsider: string;
const original = { ...config };
let calls: { method: string; url: URL; body: string }[] = [];
let graph: (path: string, url: URL) => unknown;

const post = (url: string, payload: object, t = owner) => app.inject({ method: "POST", url, payload, headers: bearer(t) });
const get = (url: string, t = owner) => app.inject({ method: "GET", url, headers: bearer(t) });
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7)]);
const upload = (tenant: string, payload: Buffer, t = owner) =>
  app.inject({ method: "POST", url: `/v1/tenants/${tenant}/media`, payload, headers: { ...bearer(t), "content-type": "image/jpeg" } });

beforeAll(async () => {
  Object.assign(config, { META_APP_ID: "111", META_WHATSAPP_CONFIG_ID: "222" });
  await getRedis().flushdb();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    calls.push({ method: init?.method ?? "GET", url, body: String(init?.body ?? "") });
    const out = graph(url.pathname.replace(/^\/v[\d.]+/, ""), url);
    return out === undefined ? Response.json({ error: { message: "no" } }, { status: 400 }) : Response.json(out);
  });
  app = await testApp();
  await app.ready();
  const mk = async (name: string, billingStatus: "ACTIVE" | "NONE" | null) =>
    (await prisma.tenant.create({ data: { name, slug: `easy-${name.toLowerCase()}`, plan: "GROWTH", modules: ["PUBLISH", "REPORT", "CREATE", "SELL"], currency: "GBP", billingStatus } })).id;
  shop = await mk("Shop", "ACTIVE"); rival = await mk("Rival", "ACTIVE"); free = await mk("Free", "NONE");
  const login = async (email: string, tenants: string[]) => {
    const u = await prisma.user.create({ data: { email, name: "T", passwordHash: "x", memberships: { create: tenants.map((tenantId) => ({ tenantId, role: "OWNER" as const })) } } });
    return app.jwt.sign({ sub: u.id, role: "NONE" });
  };
  owner = await login("o@easy.test", [shop, free]);
  outsider = await login("r@easy.test", [rival]);
});
beforeEach(() => { calls = []; graph = () => undefined; });
afterAll(async () => {
  vi.restoreAllMocks(); setAsk(null);
  config.META_APP_ID = original.META_APP_ID; config.META_WHATSAPP_CONFIG_ID = original.META_WHATSAPP_CONFIG_ID;
  await prisma.auditLog.deleteMany(); await prisma.tenant.deleteMany(); await prisma.user.deleteMany();
  await app.close(); await closeQueues(); await prisma.$disconnect();
});

describe("photos", () => {
  it("stores a photo and shows it to anyone, including other websites", async () => {
    const { url } = (await upload(shop, jpeg)).json();
    expect(url).toMatch(/^http:\/\/api\.test\/media\/[a-z0-9]+\.jpg$/);
    const res = await app.inject({ method: "GET", url: new URL(url).pathname });
    expect(res.rawPayload.equals(jpeg)).toBe(true);
    expect(res.headers).toMatchObject({ "content-type": "image/jpeg", "cross-origin-resource-policy": "cross-origin", "x-content-type-options": "nosniff" });
  });
  it("refuses other files, other businesses and huge files", async () => {
    expect((await upload(shop, Buffer.from("<script>alert(1)</script>".repeat(20)))).statusCode).toBe(400);
    expect((await upload(shop, jpeg, outsider)).statusCode).toBe(404);
    expect((await upload(shop, Buffer.concat([jpeg, Buffer.alloc(3 * 1024 * 1024)]))).statusCode).toBe(413);
  });
});

describe("AI helpers", () => {
  it("reads a menu into items without saving them", async () => {
    setAsk(async (schema) => schema.parse({ items: [
      { name: " Jollof Rice ", category: "Rice", description: null, price: null, sizes: [{ label: "4L", serves: "5", price: 25 }, { label: "12L", serves: null, price: 65.5 }], allergens: [] },
      { name: "Puff puff", category: null, description: null, price: 5, sizes: [], allergens: ["Gluten"] },
    ] }));
    const { items } = (await post(`/v1/tenants/${free}/ai/menu`, { text: "jollof 4l 25 12l 65.50, puff puff 5" })).json();
    expect(items[0]).toMatchObject({ name: "Jollof Rice", options: [{ label: "4L", serves: "5", priceMinor: 2500 }, { label: "12L", priceMinor: 6550 }] });
    expect(items[1]).toMatchObject({ priceMinor: 500, allergens: ["Gluten"] });
    expect(await prisma.product.count({ where: { tenantId: free } })).toBe(0);
    expect((await post(`/v1/tenants/${free}/ai/menu`, { text: "abc" }, outsider)).statusCode).toBe(404);
  });
  it("stops at a daily limit", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await getRedis().set(`ai-help:${shop}:${day}`, 20);
    expect((await post(`/v1/tenants/${shop}/ai/brand`, { about: "We sell cakes" })).statusCode).toBe(429);
  });
});

describe("one approval for Facebook and Instagram", () => {
  it("connects the Page, its Instagram and Instagram messages together", async () => {
    graph = (path) => {
      if (path === "/oauth/access_token") return { access_token: "user-token" };
      if (path === "/me/accounts") return { data: [{ id: "501", name: "Shop Page", access_token: "page-token", instagram_business_account: { id: "901", username: "shop" } }] };
      if (path === "/501/subscribed_apps") return { success: true };
    };
    const { authorizationUrl } = (await post(`/v1/tenants/${shop}/social-accounts/connect`, { platform: "FACEBOOK", redirectTo: `http://web.test/clients/${shop}/accounts` })).json();
    expect(new URL(authorizationUrl).searchParams.get("scope")).toContain("instagram_manage_messages");
    const done = await app.inject({ method: "GET", url: `/v1/oauth/facebook/callback?code=abc&state=${new URL(authorizationUrl).searchParams.get("state")}` });
    expect(done.headers.location).toContain("connected=2");
    expect((await get(`/v1/tenants/${shop}/social-accounts`)).json().map((a: { platform: string }) => a.platform).sort()).toEqual(["FACEBOOK", "INSTAGRAM"]);
    const chat = await prisma.chatConnection.findUniqueOrThrow({ where: { channel_externalId: { channel: "INSTAGRAM", externalId: "901" } } });
    expect(chat.pageId).toBe("501");
    graph = () => ({ ok: true });
    calls = [];
    await metaTransport.send(chat, "777", { text: "Hi" });
    expect(calls[0]!.url.pathname).toMatch(/\/501\/messages$/);
    expect(calls[0]!.url.host).toBe("graph.facebook.com");
  });
  it("still connects the accounts if messages can't be switched on", async () => {
    graph = (path) => path === "/oauth/access_token" ? { access_token: "u" } : path === "/me/accounts" ? { data: [{ id: "502", name: "R", access_token: "p", instagram_business_account: { id: "902", username: "r" } }] } : undefined;
    const { authorizationUrl } = (await post(`/v1/tenants/${rival}/social-accounts/connect`, { platform: "INSTAGRAM" }, outsider)).json();
    const done = await app.inject({ method: "GET", url: `/v1/oauth/instagram/callback?code=abc&state=${new URL(authorizationUrl).searchParams.get("state")}` });
    expect(done.headers.location).toContain("connected=2");
    expect(await prisma.chatConnection.count({ where: { tenantId: rival } })).toBe(0);
  });
});

describe("WhatsApp pop-up", () => {
  const numbers = (path: string) => {
    if (path === "/oauth/access_token") return { access_token: "wa-token" };
    if (path === "/33333/phone_numbers") return { data: [{ id: "44444", display_phone_number: "+44 7700 900123" }] };
    if (path === "/33333/subscribed_apps" || path === "/44444/register") return { success: true };
  };
  const signup = (tenant: string, body: object, t = owner) => post(`/v1/tenants/${tenant}/chat/whatsapp-signup`, { code: "one-time-code", wabaId: "33333", ...body }, t);

  it("connects the number already on their phone, without registering it again", async () => {
    graph = numbers;
    const res = await signup(shop, { usesBusinessApp: true });
    expect(res.json()).toEqual({ handle: "+44 7700 900123" });
    expect(calls.some((c) => c.url.pathname.endsWith("/register"))).toBe(false);
    expect(calls.some((c) => c.url.pathname.endsWith("/33333/subscribed_apps") && c.method === "POST")).toBe(true);
    const conn = await prisma.chatConnection.findUniqueOrThrow({ where: { channel_externalId: { channel: "WHATSAPP", externalId: "44444" } } });
    expect(decrypt(conn.accessTokenEnc)).toBe("wa-token");
    expect((await prisma.tenant.findUniqueOrThrow({ where: { id: shop } })).whatsappNumber).toBe("447700900123");
    const shown = (await get(`/v1/tenants/${shop}/chat/connections`)).json();
    expect(shown.whatsappSignup).toMatchObject({ appId: "111", configId: "222" });
    expect(JSON.stringify(shown)).not.toMatch(/accessTokenEnc|pinEnc|wa-token/);
  });

  it("won't connect a number the sign-in can't see, one that's taken, or for someone without a plan", async () => {
    graph = numbers;
    expect((await signup(shop, { phoneNumberId: "99999" })).statusCode).toBe(400);
    expect((await signup(rival, { usesBusinessApp: true }, outsider)).statusCode).toBe(409);
    expect((await signup(free, {})).statusCode).toBe(402);
    graph = () => undefined;
    const failed = await signup(shop, {});
    expect(failed.statusCode).toBe(400);
    expect(failed.json().message).not.toMatch(/graph|token|HTTP/i);
  });

  it("goes quiet when the owner answers from their own phone", async () => {
    const send = (value: object) => {
      const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: "44444" }, ...value } }] }] });
      return app.inject({ method: "POST", url: "/v1/webhooks/meta", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", config.META_APP_SECRET!).update(raw).digest("hex")}` } });
    };
    const echo = { message_echoes: [{ from: "447700900123", to: "447700900555", id: "e1", type: "text", text: { body: "I'll sort that for you" } }] };
    await send(echo); await send(echo);
    calls = [];
    await send({ contacts: [], messages: [{ from: "447700900555", id: "m1", type: "text", text: { body: "Thanks!" } }] });
    const conv = await prisma.conversation.findFirstOrThrow({ where: { tenantId: shop, customerId: "447700900555" }, include: { messages: { orderBy: { createdAt: "asc" } } } });
    expect(conv.messages.map((m) => m.author)).toEqual(["STAFF", "CUSTOMER"]);
    expect(calls).toHaveLength(0);
  });
});

it("marks a post as done after it's shared from a phone", async () => {
  const item = (await post(`/v1/tenants/${free}/content`, { title: "T", caption: "Hello" })).json();
  expect((await post(`/v1/tenants/${free}/content/${item.id}/shared`, {})).json().status).toBe("PUBLISHED");

  const product = (await post(`/v1/tenants/${free}/products`, { name: "Cake", priceMinor: 900 })).json();
  const about = (await post(`/v1/tenants/${free}/content`, { title: "C", caption: "Cake", productId: product.id })).json();
  const link = () => post(`/v1/tenants/${free}/content/${about.id}/share-link`, {});
  const { url } = (await link()).json();
  expect((await link()).json().url).toBe(url);
  const go = await app.inject({ method: "GET", url: new URL(url).pathname });
  expect(go.headers.location).toMatch(new RegExp(`/s/easy-free/p/${product.id}\\?ref=`));
});
