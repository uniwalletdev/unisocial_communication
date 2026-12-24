import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import type { FastifyInstance } from "fastify";
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { config } from "../src/config.js";
import { prisma } from "../src/lib/prisma.js";
import { closeQueues, getRedis } from "../src/modules/publishing/queue.js";
import { bearer, testApp } from "./helpers.js";

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const original = { ...config };
const people: Record<string, { email: string; verified?: boolean }> = {
  user_ola: { email: "Ola@clerk.test" }, user_client: { email: "client@clerk.test" }, user_new: { email: "new@clerk.test" },
  user_walkin: { email: "walkin@clerk.test" }, user_team: { email: "team@clerk.test" }, user_fake: { email: "client@clerk.test", verified: false },
};
let app: FastifyInstance;

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
function clerkToken(sub: string, over: object = {}, key: KeyObject = keys.privateKey, cat = "cl_B7d4PD111AAA") {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "RS256", typ: "JWT", kid: "ins_1", cat })}.${b64({ sub, sid: "sess_1", iss: "https://x.clerk.accounts.dev", azp: "http://web.test", iat: now - 5, nbf: now - 5, exp: now + 60, ...over })}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
}
const ip = () => `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const get = (url: string, t: string) => app.inject({ method: "GET", url, headers: bearer(t), remoteAddress: ip() });
const post = (url: string, payload: object | undefined, t?: string) =>
  app.inject({ method: "POST", url, ...(payload ? { payload } : {}), headers: { origin: "http://web.test", ...(t ? bearer(t) : {}) }, remoteAddress: ip() });
const office = (email: string, password: string) => post("/v1/auth/back-office", { email, password });

beforeAll(async () => {
  Object.assign(config, { CLERK_SECRET_KEY: "sk_test_x", CLERK_JWT_KEY: keys.publicKey.export({ type: "spki", format: "pem" }).toString(), SIGNUP_MODE: "invite", ADMIN_EMAIL: "ola@clerk.test", ADMIN_PASSWORD: "a-long-owner-password" });
  await getRedis().flushdb();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.host !== "api.clerk.com") throw new Error(`unexpected call to ${url.host}`);
    const id = url.pathname.split("/").pop()!;
    const p = people[id]!;
    return Response.json({ id, first_name: "Test", last_name: null, primary_email_address_id: "e1", email_addresses: [{ id: "e1", email_address: p.email, verification: { status: p.verified === false ? "unverified" : "verified" } }] });
  });
  app = await testApp();
  await app.ready();
  const hash = await bcrypt.hash("old-password-1", 4);
  await prisma.user.create({ data: { email: "ola@clerk.test", name: "Ola", passwordHash: hash, platformRole: "ADMIN" } });
  await prisma.user.create({ data: { email: "staff@clerk.test", name: "Staff", passwordHash: hash, platformRole: "STAFF" } });
  await prisma.user.create({ data: { email: "client@clerk.test", name: "Client", passwordHash: hash, memberships: { create: { role: "OWNER", tenant: { create: { name: "Old Shop", slug: "old-shop" } } } } } });
});
afterAll(async () => {
  vi.restoreAllMocks();
  for (const k of ["CLERK_SECRET_KEY", "CLERK_JWT_KEY", "ADMIN_EMAIL", "ADMIN_PASSWORD"] as const) config[k] = original[k];
  config.SIGNUP_MODE = original.SIGNUP_MODE;
  await prisma.auditLog.deleteMany(); await prisma.tenant.deleteMany(); await prisma.user.deleteMany();
  await app.close(); await closeQueues(); await prisma.$disconnect();
});

describe("customers with Clerk", () => {
  it("keeps an existing client's business when they sign in with the same confirmed email", async () => {
    const me = (await get("/v1/auth/me", clerkToken("user_client"))).json();
    expect(me.memberships).toHaveLength(1);
    expect(me.memberships[0].tenant.name).toBe("Old Shop");
    expect(me.platformRole).toBe("NONE");
  });

  it("won't hand over an account to an unconfirmed email", async () => {
    expect((await get("/v1/auth/me", clerkToken("user_fake"))).statusCode).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { email: "client@clerk.test" } })).clerkUserId).toBe("user_client");
  });

  it("rejects forged, expired and other websites' sign-ins", async () => {
    const past = Math.floor(Date.now() / 1000) - 600;
    const good = clerkToken("user_client");
    const none = `${b64({ alg: "none" })}.${good.split(".")[1]}.`;
    const bad = [clerkToken("user_client", {}, stranger.privateKey), clerkToken("user_client", { exp: past }), clerkToken("user_client", { azp: "https://evil.test" }), clerkToken("user_client", { azp: undefined }), clerkToken("user_client", {}, keys.privateKey, "cl_B7d4PD333AAA"), none];
    for (const t of bad) expect((await get("/v1/auth/me", t)).statusCode).toBe(401);
  });

  it("never opens the back office, even with the owner's own email", async () => {
    const t = clerkToken("user_ola");
    expect((await get("/v1/auth/me", t)).json().platformRole).toBe("NONE");
    expect((await get("/v1/admin/overview", t)).statusCode).toBe(403);
    expect((await get("/v1/tenants", t)).json()).toEqual([]);
    expect((await post("/v1/invites", undefined, t)).statusCode).toBe(403);
  });

  it("needs an invite to open a business, once", async () => {
    const owner = (await office("ola@clerk.test", "a-long-owner-password")).json().token;
    const t = clerkToken("user_new");
    const form = { businessName: "New Shop", currency: "GBP", acceptTerms: true };
    expect((await post("/v1/auth/business", form, t)).statusCode).toBe(403);
    const invite = async () => new URL((await post("/v1/invites", undefined, owner)).json().url).searchParams.get("invite")!;
    const code = await invite();
    expect((await post("/v1/auth/business", { ...form, invite: code }, t)).statusCode).toBe(200);
    expect((await get("/v1/auth/me", t)).json().memberships[0].role).toBe("OWNER");
    expect((await post("/v1/auth/business", { ...form, invite: await invite() }, t)).statusCode).toBe(409);
    expect((await post("/v1/auth/business", { ...form, invite: code }, clerkToken("user_team"))).statusCode).toBe(400);
  });

  it("lets anyone open a business when sign-up is open, on the free limits even before Stripe is set up", async () => {
    config.SIGNUP_MODE = "open";
    try {
      expect((await app.inject({ method: "GET", url: "/v1/auth/signup", remoteAddress: ip() })).json()).toEqual({ mode: "open", allowed: true });
      const t = clerkToken("user_walkin");
      const form = { businessName: "Walk In", currency: "GBP", acceptTerms: true };
      const res = await post("/v1/auth/business", form, t);
      expect(res.statusCode).toBe(200);
      const { tenantId } = res.json();
      expect((await get(`/v1/tenants/${tenantId}/billing`, t)).json()).toMatchObject({ status: "NONE", ai: { used: 0, limit: 3 }, available: false });
      expect((await post("/v1/auth/business", form, t)).statusCode).toBe(409);
      expect((await get("/v1/admin/overview", t)).statusCode).toBe(403);
    } finally { config.SIGNUP_MODE = "invite"; }
  });

  it("matches a team member added by email, with no password needed", async () => {
    const tenantId = (await get("/v1/auth/me", clerkToken("user_client"))).json().memberships[0].tenant.id;
    expect((await post(`/v1/tenants/${tenantId}/members`, { email: "Team@clerk.test", name: "T", role: "APPROVER" }, clerkToken("user_client"))).statusCode).toBe(200);
    expect((await get("/v1/auth/me", clerkToken("user_team"))).json().memberships[0].role).toBe("APPROVER");
  });

  it("closes the old customer login and sign-up", async () => {
    expect((await post("/v1/auth/login", { email: "client@clerk.test", password: "old-password-1" })).statusCode).toBe(401);
    expect((await post("/v1/auth/signup", { businessName: "Xx", name: "X", email: "x@clerk.test", password: "long-enough-1", acceptTerms: true })).statusCode).toBe(403);
    const client = await prisma.user.findUniqueOrThrow({ where: { email: "client@clerk.test" } });
    expect((await get("/v1/auth/me", app.jwt.sign({ sub: client.id, role: "ADMIN" }))).statusCode).toBe(401);
  });
});

describe("back office login from Railway", () => {
  it("opens with the owner's details and not the old password", async () => {
    const ok = await office("OLA@clerk.test", "a-long-owner-password");
    expect(ok.statusCode).toBe(200);
    expect((await get("/v1/admin/overview", ok.json().token)).statusCode).toBe(200);
    expect((await office("ola@clerk.test", "old-password-1")).statusCode).toBe(401);
    expect((await office("ola@clerk.test", "wrong-password-here")).statusCode).toBe(401);
    expect((await office("client@clerk.test", "old-password-1")).statusCode).toBe(401);
    expect((await office("staff@clerk.test", "old-password-1")).statusCode).toBe(200);
  });

  it("signs old sessions out when the details change", async () => {
    const t = (await office("ola@clerk.test", "a-long-owner-password")).json().token;
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: "ola@clerk.test" } });
    expect((await get("/v1/admin/overview", app.jwt.sign({ sub: owner.id, role: "ADMIN" }))).statusCode).toBe(401);
    config.ADMIN_PASSWORD = "a-different-password";
    expect((await get("/v1/admin/overview", t)).statusCode).toBe(401);
    config.ADMIN_PASSWORD = "short";
    expect((await office("ola@clerk.test", "short")).statusCode).toBe(401);
    config.ADMIN_PASSWORD = "a-long-owner-password";
  });
});
