import bcrypt from "bcryptjs";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { PlatformRole } from "../../generated/prisma/enums.js";
import { AppError, conflict, forbidden, unauthorized } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";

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

  app.post("/v1/auth/login", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    schema: { body: z.object({ email: Email, password: z.string() }) },
  }, async (req) => {
    const user = await prisma.user.findUnique({ where: { email: req.body.email } });
    if (!user || !(await bcrypt.compare(req.body.password, user.passwordHash))) {
      throw unauthorized("Invalid email or password");
    }
    return { token: app.jwt.sign({ sub: user.id, role: user.platformRole }), user: publicUser(user) };
  });

  app.get("/v1/auth/me", { preHandler: app.authenticate }, async (req) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user.sub },
      include: { memberships: { include: { tenant: { select: { id: true, name: true, slug: true } } } } },
    });
    if (!user) throw unauthorized();
    return {
      ...publicUser(user),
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
