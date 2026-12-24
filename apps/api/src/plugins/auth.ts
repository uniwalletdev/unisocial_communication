import fp from "fastify-plugin";
import fjwt from "@fastify/jwt";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { PlatformRole, ServiceModule, Tenant, TenantRole } from "../generated/prisma/client.js";
import { config } from "../config.js";
import { ownerLogin, ownerStamp } from "../lib/back-office.js";
import { clerkEnabled, clerkUser, looksLikeClerkToken } from "../lib/clerk.js";
import { prisma } from "../lib/prisma.js";
import { forbidden, notFound, unauthorized } from "../lib/errors.js";

export interface JwtUser {
  sub: string;
  role: PlatformRole;
  /** Set when the owner signed in with the details kept in Railway. */
  owner?: string;
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: JwtUser;
    user: JwtUser;
  }
}

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export const ROLE_RANK: Record<TenantRole, number> = { VIEWER: 1, APPROVER: 2, MANAGER: 3, OWNER: 4 };

export default fp(async (app) => {
  await app.register(fjwt, {
    secret: config.JWT_SECRET,
    sign: { expiresIn: "7d" },
    verify: { extractToken: bearerToken },
  });
  app.decorate("authenticate", async (req: FastifyRequest) => {
    const token = bearerToken(req);
    if (token && clerkEnabled() && looksLikeClerkToken(token)) {
      const user = await clerkUser(token);
      if (!user) throw unauthorized();
      // A customer sign-in never opens the back office, even for the owner's own email address.
      req.user = { sub: user.id, role: "NONE" };
      return;
    }
    try {
      await req.jwtVerify();
    } catch {
      throw unauthorized();
    }
    const user = await prisma.user.findUnique({ where: { id: req.user.sub }, select: { email: true, passwordChangedAt: true, platformRole: true } });
    const issuedAt = (req.user as JwtUser & { iat?: number }).iat ?? 0;
    if (!user || (user.passwordChangedAt && issuedAt < Math.floor(user.passwordChangedAt.getTime() / 1000))) throw unauthorized();
    // The owner's address only works with the current details from Railway, once those are set.
    if ((req.user.owner || user.email === ownerLogin()?.email) && req.user.owner !== ownerStamp()) throw unauthorized();
    // With Clerk on, our own sessions are for the platform team only.
    if (clerkEnabled() && user.platformRole === "NONE") throw unauthorized();
    req.user.role = user.platformRole;
  });
});

/**
 * `Authorization: Bearer <token>`, or `X-Auth-Token: <token>` for clients whose
 * Authorization header is taken by something else (e.g. a proxy that adds Basic credentials).
 */
function bearerToken(req: FastifyRequest): string | undefined {
  const alt = req.headers["x-auth-token"];
  if (typeof alt === "string" && alt) return alt;
  return /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ""))?.[1];
}

export function isPlatformStaff(user: JwtUser) {
  return user.role === "ADMIN" || user.role === "STAFF";
}

export interface TenantContext {
  tenant: Tenant;
  role: TenantRole;
  userId: string;
}

/**
 * Resolve the caller's access to a tenant.
 * Platform ADMIN acts as OWNER and STAFF as MANAGER on every tenant;
 * everyone else needs a Membership. Optionally enforce a minimum role and
 * that a service module is enabled for the tenant's plan.
 */
export async function tenantContext(
  req: FastifyRequest,
  tenantId: string,
  opts: { minRole?: TenantRole; module?: ServiceModule } = {},
): Promise<TenantContext> {
  const user = req.user;
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw notFound("Client");

  let role: TenantRole | undefined;
  if (user.role === "ADMIN") role = "OWNER";
  else if (user.role === "STAFF") role = "MANAGER";
  else {
    const m = await prisma.membership.findUnique({
      where: { userId_tenantId: { userId: user.sub, tenantId } },
    });
    role = m?.role;
  }
  if (!role) throw notFound("Client"); // don't reveal existence
  if (opts.minRole && ROLE_RANK[role] < ROLE_RANK[opts.minRole]) {
    throw forbidden(`Requires ${opts.minRole} role or higher`);
  }
  if (opts.module && !tenant.modules.includes(opts.module)) {
    throw forbidden(`The ${opts.module} module is not enabled for this client`);
  }
  return { tenant, role, userId: user.sub };
}
