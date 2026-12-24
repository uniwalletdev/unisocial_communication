import bcrypt from "bcryptjs";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { AutopilotLevel, Plan, ServiceModule, TenantRole, TenantStatus } from "../../generated/prisma/enums.js";
import { audit } from "../../lib/audit.js";
import { clerkEnabled } from "../../lib/clerk.js";
import { badRequest, conflict, forbidden } from "../../lib/errors.js";
import { allowedModules } from "../../lib/plans.js";
import { prisma } from "../../lib/prisma.js";
import { isPlatformStaff, tenantContext } from "../../plugins/auth.js";
import { uniqueSlug } from "./service.js";

const TenantParams = z.object({ tenantId: z.string() });
/**
 * WhatsApp number in international format, digits only. Forgiving about how people type it:
 * "+44 07770 123456" → "447770123456", "+234 0801…" → "234801…" (the 0 after the country code is dropped).
 */
export const normalizePhone = (v: string) => v.replace(/[^\d]/g, "").replace(/^00/, "").replace(/^(44|234|233|254|27|353|61|64)0/, "$1");
const Phone = z.string().transform(normalizePhone).pipe(z.string().regex(/^\d{7,15}$/, "Use international format, e.g. +44 7700 900123"));

const BrandInput = z.object({
  description: z.string().max(2000).optional(),
  audience: z.string().max(1000).optional(),
  toneOfVoice: z.string().max(300).optional(),
  primaryColor: z.string().max(20).optional(),
  secondaryColor: z.string().max(20).optional(),
  logoUrl: z.url({ protocol: /^https?$/ }).nullable().optional(),
  keywords: z.array(z.string()).max(50).optional(),
  bannedWords: z.array(z.string()).max(100).optional(),
  hashtags: z.array(z.string()).max(50).optional(),
  postingTimes: z.record(z.string(), z.array(z.string().regex(/^\d{2}:\d{2}$/))).optional(),
});

const CreateTenant = z.object({
  name: z.string().min(2).max(120),
  slug: z.string().regex(/^[a-z0-9-]{3,48}$/).optional(),
  industry: z.string().max(80).optional(),
  country: z.string().length(2).optional(),
  currency: z.string().length(3).default("USD"),
  timezone: z.string().default("UTC"),
  plan: z.enum(Plan).default("STARTER"),
  autopilotLevel: z.enum(AutopilotLevel).default("ASSISTED"),
  modules: z.array(z.enum(ServiceModule)).optional(),
  whatsappNumber: Phone.optional(),
  brand: BrandInput.optional(),
  owner: z.object({ email: z.email(), name: z.string().min(1), password: z.string().min(8).optional() }).optional(),
});

const UpdateTenant = z.object({
  name: z.string().min(2).max(120).optional(),
  industry: z.string().max(80).nullable().optional(),
  country: z.string().length(2).nullable().optional(),
  currency: z.string().length(3).optional(),
  timezone: z.string().optional(),
  status: z.enum(TenantStatus).optional(),
  plan: z.enum(Plan).optional(),
  autopilotLevel: z.enum(AutopilotLevel).optional(),
  modules: z.array(z.enum(ServiceModule)).optional(),
  whatsappNumber: Phone.nullable().optional(),
  /** Staff only: take a self-signed-up client off online billing and look after them directly. */
  complimentary: z.literal(true).optional(),
});

export const tenantRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", app.authenticate);

  app.get("/v1/tenants", async (req) => {
    const where = isPlatformStaff(req.user) ? {} : { memberships: { some: { userId: req.user.sub } } };
    const tenants = await prisma.tenant.findMany({
      where,
      orderBy: { createdAt: "desc" },
      omit: { stripeCustomerId: true, stripeSubscriptionId: true },
      include: {
        _count: { select: { socialAccounts: true, contentItems: true, products: true } },
        socialAccounts: { select: { platform: true, status: true } },
      },
    });
    return tenants;
  });

  /** Onboard a new client. Platform staff only. */
  app.post("/v1/tenants", { schema: { body: CreateTenant } }, async (req) => {
    if (!isPlatformStaff(req.user)) throw forbidden("Only platform staff can onboard clients");
    const b = req.body;
    if (b.slug && (await prisma.tenant.findUnique({ where: { slug: b.slug } }))) throw conflict("Slug already taken");
    if (b.owner && !b.owner.password && !clerkEnabled()) throw badRequest("password is required for a new user");
    const tenant = await prisma.$transaction(async (tx) => {
      const t = await tx.tenant.create({
        data: {
          name: b.name,
          slug: b.slug ?? (await uniqueSlug(b.name)),
          industry: b.industry, country: b.country, currency: b.currency.toUpperCase(), timezone: b.timezone,
          plan: b.plan, autopilotLevel: b.autopilotLevel, modules: allowedModules(b.plan, b.modules),
          whatsappNumber: b.whatsappNumber,
          brand: { create: { ...b.brand, postingTimes: b.brand?.postingTimes } },
        },
      });
      if (b.owner) {
        const email = b.owner.email.toLowerCase();
        const user = (await tx.user.findUnique({ where: { email } })) ??
          (await tx.user.create({ data: { email, name: b.owner.name, passwordHash: b.owner.password && !clerkEnabled() ? await bcrypt.hash(b.owner.password, 12) : null } }));
        await tx.membership.create({ data: { userId: user.id, tenantId: t.id, role: "OWNER" } });
      }
      return t;
    });
    await audit({ action: "tenant.create", tenantId: tenant.id, userId: req.user.sub, entity: "Tenant", entityId: tenant.id });
    return tenant;
  });

  app.get("/v1/tenants/:tenantId", { schema: { params: TenantParams } }, async (req) => {
    const { tenant: full, role } = await tenantContext(req, req.params.tenantId);
    const { stripeCustomerId: _c, stripeSubscriptionId: _s, ...tenant } = full;
    const [brand, counts] = await Promise.all([
      prisma.brandProfile.findUnique({ where: { tenantId: tenant.id } }),
      prisma.tenant.findUnique({
        where: { id: tenant.id },
        select: { _count: { select: { socialAccounts: true, contentItems: true, products: true, orders: true } } },
      }),
    ]);
    return { ...tenant, brand, counts: counts?._count, myRole: role };
  });

  app.patch("/v1/tenants/:tenantId", { schema: { params: TenantParams, body: UpdateTenant } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER" });
    const { complimentary, ...b } = req.body;
    if ((b.plan || b.status || complimentary) && !isPlatformStaff(req.user)) throw forbidden("Plan and status are managed by the platform team");
    if (b.plan && b.plan !== ctx.tenant.plan && ctx.tenant.billingStatus !== null && !complimentary) {
      throw badRequest("This client pays online, so they change plan themselves under Plan & billing");
    }
    if (complimentary && ["TRIALING", "ACTIVE", "PAST_DUE"].includes(ctx.tenant.billingStatus ?? "")) {
      throw badRequest("Cancel their paid plan first, so they aren't charged");
    }
    const plan = b.plan ?? ctx.tenant.plan;
    let modules = b.modules ?? (b.plan ? allowedModules(plan, ctx.tenant.modules) : undefined);
    if (b.modules) {
      modules = allowedModules(plan, b.modules);
      const blocked = b.modules.filter((m) => !modules!.includes(m));
      if (blocked.length) throw badRequest(`Plan ${plan} does not include: ${blocked.join(", ")}`);
    }
    if (b.autopilotLevel === "AUTOPILOT" && !(modules ?? ctx.tenant.modules).includes("CREATE")) {
      throw badRequest("Autopilot needs the CREATE module");
    }
    if (b.autopilotLevel === "AUTOPILOT" && ctx.tenant.billingStatus !== null && !allowedModules(plan).includes("GROW")) {
      throw badRequest("Autopilot comes with the Pro plan");
    }
    const tenant = await prisma.tenant.update({
      where: { id: ctx.tenant.id },
      omit: { stripeCustomerId: true, stripeSubscriptionId: true },
      data: { ...b, currency: b.currency?.toUpperCase(), modules, ...(complimentary ? { billingStatus: null } : {}) },
    });
    await audit({ action: "tenant.update", tenantId: tenant.id, userId: ctx.userId, entity: "Tenant", entityId: tenant.id, data: req.body });
    return tenant;
  });

  app.put("/v1/tenants/:tenantId/brand", { schema: { params: TenantParams, body: BrandInput } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const brand = await prisma.brandProfile.upsert({
      where: { tenantId: ctx.tenant.id },
      create: { tenantId: ctx.tenant.id, ...req.body },
      update: req.body,
    });
    await audit({ action: "brand.update", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "BrandProfile", entityId: brand.id });
    return brand;
  });

  app.get("/v1/tenants/:tenantId/members", { schema: { params: TenantParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    const members = await prisma.membership.findMany({
      where: { tenantId: ctx.tenant.id },
      include: { user: { select: { id: true, email: true, name: true } } },
      orderBy: { createdAt: "asc" },
    });
    return members.map((m) => ({ id: m.id, role: m.role, user: m.user, createdAt: m.createdAt }));
  });

  /** Add a client-side user (owner, approver, viewer...). Creates the login if needed. */
  app.post("/v1/tenants/:tenantId/members", {
    schema: {
      params: TenantParams,
      body: z.object({ email: z.email(), name: z.string().min(1), role: z.enum(TenantRole), password: z.string().min(8).optional() }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER" });
    const email = req.body.email.toLowerCase();
    let user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      // With Clerk, they sign up with this email address and are matched to this business.
      if (!req.body.password && !clerkEnabled()) throw badRequest("password is required for a new user");
      user = await prisma.user.create({ data: { email, name: req.body.name, passwordHash: req.body.password && !clerkEnabled() ? await bcrypt.hash(req.body.password, 12) : null } });
    }
    const m = await prisma.membership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId: ctx.tenant.id } },
      create: { userId: user.id, tenantId: ctx.tenant.id, role: req.body.role },
      update: { role: req.body.role },
    });
    await audit({ action: "member.upsert", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "Membership", entityId: m.id, data: { email, role: m.role } });
    return { id: m.id, role: m.role, user: { id: user.id, email: user.email, name: user.name } };
  });

  app.delete("/v1/tenants/:tenantId/members/:memberId", {
    schema: { params: TenantParams.extend({ memberId: z.string() }) },
  }, async (req, reply) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER" });
    await prisma.membership.deleteMany({ where: { id: req.params.memberId, tenantId: ctx.tenant.id } });
    return reply.status(204).send();
  });

  app.get("/v1/tenants/:tenantId/audit", {
    schema: { params: TenantParams, querystring: z.object({ limit: z.coerce.number().min(1).max(200).default(50) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    return prisma.auditLog.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: req.query.limit,
      include: { user: { select: { name: true, email: true } } },
    });
  });
};
