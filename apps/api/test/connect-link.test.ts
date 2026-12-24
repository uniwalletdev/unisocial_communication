import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { isWebUrl } from "../src/lib/origins.js";
import { closeQueues } from "../src/modules/publishing/queue.js";
import { bearer, testApp } from "./helpers.js";

let app: FastifyInstance;
let tenantId: string;
let manager: string;
let viewer: string;

const create = (token = manager, headers = {}) =>
  app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/connect-link`, headers: { ...bearer(token), ...headers } });
const tokenOf = (url: string) => url.split("/connect/")[1]!;
const open = (token: string) => app.inject({ method: "GET", url: `/v1/public/connect/${token}` });
const start = (token: string, platform = "SANDBOX") =>
  app.inject({ method: "POST", url: `/v1/public/connect/${token}`, payload: { platform } });

beforeAll(async () => {
  app = await testApp();
  await app.ready();
  tenantId = (await prisma.tenant.create({ data: { name: "Friend Shop", slug: "friend-shop-link-test" } })).id;
  const login = async (email: string, role: "MANAGER" | "VIEWER") => {
    const u = await prisma.user.create({ data: { email, name: role, passwordHash: "x" } });
    await prisma.membership.create({ data: { userId: u.id, tenantId, role } });
    return app.jwt.sign({ sub: u.id, role: "NONE" });
  };
  manager = await login("m@link.test", "MANAGER");
  viewer = await login("v@link.test", "VIEWER");
});

afterAll(async () => {
  // The flow test needs a database with no users.
  await prisma.auditLog.deleteMany({ where: { tenantId } });
  await prisma.tenant.delete({ where: { id: tenantId } });
  await prisma.user.deleteMany({ where: { email: { endsWith: "@link.test" } } });
  await app.close();
  await closeQueues();
  await prisma.$disconnect();
});

describe("client connect link", () => {
  it("lets a client connect an account without a UniSocial login", async () => {
    const made = await create();
    expect(made.statusCode).toBe(200);
    expect(made.json().url).toMatch(/^http:\/\/web\.test\/connect\//);
    const token = tokenOf(made.json().url);

    const page = await open(token);
    expect(page.json()).toMatchObject({ businessName: "Friend Shop", accounts: [] });
    expect(page.json().platforms.length).toBeGreaterThan(0);

    const consent = new URL((await start(token)).json().authorizationUrl);
    const authorize = await app.inject({ method: "GET", url: consent.pathname + consent.search });
    const callback = new URL(authorize.headers.location as string);
    const done = await app.inject({ method: "GET", url: callback.pathname + callback.search });
    expect(done.headers.location).toContain(`http://web.test/connect/${token}?connected=1`);

    const after = (await open(token)).json();
    expect(after.accounts).toHaveLength(1);
    expect(Object.keys(after.accounts[0]).sort()).toEqual(["handle", "platform"]);
  });

  it("gives no access to anything else", async () => {
    const token = tokenOf((await create()).json().url);
    const res = await app.inject({ method: "GET", url: `/v1/tenants/${tenantId}/social-accounts`, headers: bearer(token) });
    expect(res.statusCode).toBe(401);
  });

  it("stops the old link when a new one is made, and on cancel", async () => {
    const first = tokenOf((await create()).json().url);
    const second = tokenOf((await create()).json().url);
    expect((await open(first)).statusCode).toBe(404);
    expect((await open(second)).statusCode).toBe(200);
    const del = await app.inject({ method: "DELETE", url: `/v1/tenants/${tenantId}/connect-link`, headers: bearer(manager) });
    expect(del.statusCode).toBe(204);
    expect((await open(second)).statusCode).toBe(404);
    expect((await start(second)).statusCode).toBe(404);
  });

  it("only managers can make one, and made-up links and networks that aren't set up are refused", async () => {
    expect((await create(viewer)).statusCode).toBe(403);
    expect((await open("a".repeat(43))).statusCode).toBe(404);
    const token = tokenOf((await create()).json().url);
    expect((await start(token, "TIKTOK")).statusCode).toBe(400);
  });

  it("never sends people to a site that isn't ours", async () => {
    const res = await create(manager, { origin: "https://evil.test" });
    expect(res.json().url).toMatch(/^http:\/\/web\.test\//);
    expect(isWebUrl("http://web.test/clients/1")).toBe(true);
    expect(isWebUrl("http://web.test.evil.test/")).toBe(false);
    expect(isWebUrl("nonsense")).toBe(false);
  });
});
