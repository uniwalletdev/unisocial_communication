import bcrypt from "bcryptjs";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { PlatformRole } from "../../generated/prisma/enums.js";
import { audit } from "../../lib/audit.js";
import { ownerLogin, ownerLoginMatches, ownerLoginProblem, ownerStamp } from "../../lib/back-office.js";
import { clerkEnabled } from "../../lib/clerk.js";
import { randomToken } from "../../lib/crypto.js";
import { AppError, conflict, forbidden, unauthorized } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";

/** A real bcrypt hash that nothing matches, so unknown emails take as long to refuse as wrong passwords. */
const NO_MATCH = bcrypt.hashSync(randomToken(24), 12);
const Email = z.email().transform((e) => e.toLowerCase());
const Password = z.string().min(8, "Password must be at least 8 characters");

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  /** One-time setup: creates the first platform ADMIN. Disabled once any user exists. */
  app.post("/v1/auth/bootstrap", {
    schema: { body: z.object({ email: Email, name: z.string().min(1), password: Password }) },
  }, async (req) => {
    if ((await prisma.user.count()) > 0) throw forbidden("Platform already initialised");
    const user = await prisma.user.create({
      data: { email: req.body.email, name: req.body.name, passwordHash: await bcrypt.hash(req.body.password, 12), platformRole: "ADMIN" },
    });
    return { token: app.jwt.sign({ sub: user.id, role: user.platformRole }), user: publicUser(user) };
  });

  /** Shared by the sign-in routes. Checks the owner's details from Railway first, then team members' own passwords. */
  const passwordLogin = async (email: string, password: string, staffOnly: boolean) => {
    if (ownerLoginMatches(email, password)) {
      const owner = await prisma.user.upsert({
        where: { email: email.toLowerCase() }, update: { platformRole: "ADMIN" }, create: { email: email.toLowerCase(), name: "Owner", platformRole: "ADMIN" },
      });
      return { token: app.jwt.sign({ sub: owner.id, role: owner.platformRole, owner: ownerStamp()! }, { expiresIn: "12h" }), user: publicUser(owner) };
    }
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    const usable = user?.passwordHash && user.email !== ownerLogin()?.email ? user.passwordHash : NO_MATCH;
    const ok = await bcrypt.compare(password, usable);
    if (!ok || !user || usable === NO_MATCH || (staffOnly && user.platformRole === "NONE")) throw unauthorized("Invalid email or password");
    return { token: app.jwt.sign({ sub: user.id, role: user.platformRole }), user: publicUser(user) };
  };

  app.post("/v1/auth/login", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    schema: { body: z.object({ email: Email, password: z.string().max(200) }) },
  }, async (req) => passwordLogin(req.body.email, req.body.password, clerkEnabled()));

  /** The back office has its own door: never customers, never Clerk. */
  app.post("/v1/auth/back-office", {
    config: { rateLimit: { max: 10, timeWindow: "5 minutes" } },
    schema: { body: z.object({ email: Email, password: z.string().max(200) }) },
  }, async (req) => {
    const problem = ownerLoginProblem();
    if (problem) app.log.warn(`Back office login: ${problem}`);
    const res = await passwordLogin(req.body.email, req.body.password, true);
    await audit({ action: "auth.back_office_login", userId: res.user.id });
    return res;
  });

  /**
   * Same as login, but credentials come in an `Authorization: Basic` header.
   * Lets scripts and integrations (e.g. a secrets proxy) get a token without putting the password in a body.
   */
  app.post("/v1/auth/token", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const header = String(req.headers.authorization ?? "");
    const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header.trim());
    const decoded = m ? Buffer.from(m[1]!, "base64").toString("utf8") : "";
    const i = decoded.indexOf(":");
    if (i < 1) throw unauthorized("Send Authorization: Basic base64(email:password)");
    return passwordLogin(decoded.slice(0, i).trim(), decoded.slice(i + 1), clerkEnabled());
  });

  app.get("/v1/auth/me", { preHandler: app.authenticate }, async (req) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user.sub },
      include: { memberships: { include: { tenant: { select: { id: true, name: true, slug: true, modules: true, billingStatus: true, industry: true } } } } },
    });
    if (!user) throw unauthorized();
    return {
      ...publicUser(user),
      platformRole: req.user.role, // what this sign-in allows, which can be less than the account has
      memberships: user.memberships.map((m) => ({ role: m.role, tenant: m.tenant })),
    };
  });

  /** Platform ADMIN creates internal team members (STAFF / ADMIN). */
  app.post("/v1/users", {
    preHandler: app.authenticate,
    schema: { body: z.object({ email: Email, name: z.string().min(1), password: Password, platformRole: z.enum(PlatformRole).default("STAFF") }) },
  }, async (req) => {
    if (req.user.role !== "ADMIN") throw forbidden("Only platform admins can add team members");
    if (await prisma.user.findUnique({ where: { email: req.body.email } })) throw conflict("A user with this email already exists");
    const user = await prisma.user.create({
      data: { email: req.body.email, name: req.body.name, platformRole: req.body.platformRole, passwordHash: await bcrypt.hash(req.body.password, 12) },
    });
    return publicUser(user);
  });

  app.get("/v1/users", { preHandler: app.authenticate }, async (req) => {
    if (req.user.role !== "ADMIN") throw new AppError(403, "forbidden", "Admins only");
    const users = await prisma.user.findMany({ where: { platformRole: { not: "NONE" } }, orderBy: { createdAt: "asc" } });
    return users.map(publicUser);
  });
};

export function publicUser(u: { id: string; email: string; name: string; platformRole: PlatformRole; createdAt: Date }) {
  return { id: u.id, email: u.email, name: u.name, platformRole: u.platformRole, createdAt: u.createdAt };
}
