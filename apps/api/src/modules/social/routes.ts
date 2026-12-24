import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { config } from "../../config.js";
import { SocialPlatform } from "../../generated/prisma/enums.js";
import { audit } from "../../lib/audit.js";
import { pkceChallenge, randomToken } from "../../lib/crypto.js";
import { AppError, badRequest, notFound } from "../../lib/errors.js";
import { isWebUrl } from "../../lib/origins.js";
import { prisma } from "../../lib/prisma.js";
import { tenantContext } from "../../plugins/auth.js";
import { requireSubscription } from "../billing/access.js";
import { connectInstagramChat } from "../chat/connect.js";
import { createConnectLink, findConnectLink, revokeConnectLink } from "./connect-links.js";
import { listProviders, requireConfiguredProvider } from "./providers/index.js";
import { publicAccount, upsertConnectedProfiles } from "./service.js";

const callbackUrl = (platform: string) => `${config.API_PUBLIC_URL}/v1/oauth/${platform.toLowerCase()}/callback`;

/** Remember who is connecting what, and return the platform's own consent page. */
async function startConnect(o: { tenantId: string; userId: string; platform: SocialPlatform; redirectTo?: string }) {
  const provider = requireConfiguredProvider(o.platform);
  const state = randomToken();
  const codeVerifier = provider.usesPkce ? randomToken(48) : undefined;
  await prisma.oAuthState.create({
    data: {
      state, tenantId: o.tenantId, userId: o.userId, platform: provider.platform, codeVerifier,
      redirectTo: o.redirectTo, expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    },
  });
  return provider.authorizationUrl({
    state, redirectUri: callbackUrl(provider.platform), codeChallenge: codeVerifier && pkceChallenge(codeVerifier),
  });
}

/** What a client can pick on their connect page. The practice network only shows while no real one is set up. */
function publicPlatforms() {
  const ready = listProviders().filter((p) => p.configured);
  const real = ready.filter((p) => p.platform !== "SANDBOX");
  return (real.length ? real : ready).map(({ platform, label }) => ({ platform, label }));
}

async function openLink(token: string) {
  const link = await findConnectLink(token);
  const tenant = link && (await prisma.tenant.findUnique({ where: { id: link.tenantId } }));
  if (!link || !tenant) throw new AppError(404, "link_expired", "This link has expired or was cancelled. Ask for a new one.");
  return { link, tenant };
}

const TenantParams = z.object({ tenantId: z.string() });
const LinkParams = z.object({ token: z.string().min(20).max(100) });

export const socialRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/v1/platforms", { preHandler: app.authenticate }, async () => listProviders());

  app.get("/v1/tenants/:tenantId/social-accounts", {
    preHandler: app.authenticate,
    schema: { params: TenantParams },
  }, async (req) => {
    await tenantContext(req, req.params.tenantId);
    const accounts = await prisma.socialAccount.findMany({
      where: { tenantId: req.params.tenantId },
      orderBy: [{ platform: "asc" }, { connectedAt: "asc" }],
    });
    return accounts.map(publicAccount);
  });

  /** Step 1: get the platform's consent URL. The client is sent there to approve access. */
  app.post("/v1/tenants/:tenantId/social-accounts/connect", {
    preHandler: app.authenticate,
    schema: {
      params: TenantParams,
      body: z.object({ platform: z.enum(SocialPlatform), redirectTo: z.string().url().optional() }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    if (req.body.platform !== "SANDBOX") requireSubscription(ctx.tenant);
    if (req.body.redirectTo && !isWebUrl(req.body.redirectTo)) {
      throw badRequest("redirectTo must be on the web app's origin");
    }
    return {
      authorizationUrl: await startConnect({
        tenantId: ctx.tenant.id, userId: ctx.userId, platform: req.body.platform, redirectTo: req.body.redirectTo,
      }),
    };
  });

  /** Make a link the client can open to connect their own accounts, no UniSocial login needed. */
  app.post("/v1/tenants/:tenantId/connect-link", {
    preHandler: app.authenticate,
    schema: { params: TenantParams },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    requireSubscription(ctx.tenant);
    const from = req.headers.origin;
    const origin = from && isWebUrl(from) ? new URL(from).origin : config.WEB_PUBLIC_URL;
    const { token, expiresAt } = await createConnectLink({ tenantId: ctx.tenant.id, userId: ctx.userId, origin });
    await audit({ action: "social.connect_link.create", tenantId: ctx.tenant.id, userId: ctx.userId });
    return { url: `${origin}/connect/${token}`, expiresAt };
  });

  app.delete("/v1/tenants/:tenantId/connect-link", {
    preHandler: app.authenticate,
    schema: { params: TenantParams },
  }, async (req, reply) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    await revokeConnectLink(ctx.tenant.id);
    await audit({ action: "social.connect_link.revoke", tenantId: ctx.tenant.id, userId: ctx.userId });
    return reply.status(204).send();
  });

  /** Public: what the client sees when they open their link. */
  app.get("/v1/public/connect/:token", {
    config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    schema: { params: LinkParams },
  }, async (req) => {
    const { tenant } = await openLink(req.params.token);
    const accounts = await prisma.socialAccount.findMany({
      where: { tenantId: tenant.id, status: "CONNECTED" }, orderBy: { connectedAt: "asc" }, select: { platform: true, handle: true },
    });
    return { businessName: tenant.name, platforms: publicPlatforms(), accounts };
  });

  app.post("/v1/public/connect/:token", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    schema: { params: LinkParams, body: z.object({ platform: z.enum(SocialPlatform) }) },
  }, async (req) => {
    const { link, tenant } = await openLink(req.params.token);
    requireSubscription(tenant);
    if (!publicPlatforms().some((p) => p.platform === req.body.platform)) throw badRequest("That network isn't available yet");
    return {
      authorizationUrl: await startConnect({
        tenantId: tenant.id, userId: link.userId, platform: req.body.platform, redirectTo: `${link.origin}/connect/${req.params.token}`,
      }),
    };
  });

  /** Step 2: platform redirects back here with ?code&state. */
  app.get("/v1/oauth/:platform/callback", {
    schema: {
      params: z.object({ platform: z.string() }),
      querystring: z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional(), error_description: z.string().optional() }),
    },
  }, async (req, reply) => {
    const { code, state, error, error_description } = req.query;
    const saved = state ? await prisma.oAuthState.findUnique({ where: { state } }) : null;
    if (saved) await prisma.oAuthState.delete({ where: { id: saved.id } });
    const back = (params: Record<string, string>) => {
      const base = saved?.redirectTo ?? `${config.WEB_PUBLIC_URL}/clients/${saved?.tenantId ?? ""}/accounts`;
      const url = new URL(base);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      return reply.redirect(url.toString());
    };
    if (!saved || saved.expiresAt < new Date() || saved.platform.toLowerCase() !== req.params.platform) {
      return back({ error: "Connection link expired or invalid – please try again" });
    }
    if (error || !code) return back({ error: error_description ?? error ?? "Access was not granted" });
    try {
      const provider = requireConfiguredProvider(saved.platform);
      const profiles = await provider.exchangeCode({
        code, redirectUri: callbackUrl(saved.platform), codeVerifier: saved.codeVerifier ?? undefined,
      });
      if (profiles.length === 0) {
        return back({ error: `No ${provider.label} accounts were found for this login` });
      }
      const accounts = await upsertConnectedProfiles(saved.tenantId, profiles);
      await connectInstagramChat(saved.tenantId, profiles).catch((e) => req.log.warn({ err: e }, "Instagram chat not connected"));
      await audit({
        action: "social.connect", tenantId: saved.tenantId, userId: saved.userId, entity: "SocialAccount",
        data: { platform: saved.platform, accounts: accounts.map((a) => a.handle) },
      });
      return back({ connected: String(accounts.length), platform: saved.platform });
    } catch (e) {
      req.log.error({ err: e }, "OAuth exchange failed");
      return back({ error: `Could not connect: ${(e as Error).message}` });
    }
  });

  /** Simulated consent screen for the SANDBOX network. */
  app.get("/v1/oauth/sandbox/authorize", {
    schema: { querystring: z.object({ state: z.string(), redirect_uri: z.string().url() }) },
  }, async (req, reply) => {
    requireConfiguredProvider("SANDBOX");
    if (req.query.redirect_uri !== callbackUrl("SANDBOX")) throw badRequest("Invalid redirect_uri");
    const url = new URL(req.query.redirect_uri);
    url.searchParams.set("code", `sandbox-${randomToken(9)}`);
    url.searchParams.set("state", req.query.state);
    return reply.redirect(url.toString());
  });

  app.delete("/v1/tenants/:tenantId/social-accounts/:accountId", {
    preHandler: app.authenticate,
    schema: { params: TenantParams.extend({ accountId: z.string() }) },
  }, async (req, reply) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const acc = await prisma.socialAccount.findFirst({ where: { id: req.params.accountId, tenantId: ctx.tenant.id } });
    if (!acc) throw notFound("Social account");
    await prisma.socialAccount.delete({ where: { id: acc.id } });
    await audit({ action: "social.disconnect", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "SocialAccount", entityId: acc.id, data: { platform: acc.platform, handle: acc.handle } });
    return reply.status(204).send();
  });
};
