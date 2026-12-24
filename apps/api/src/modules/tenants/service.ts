import type { Prisma } from "../../generated/prisma/client.js";
import { shortCode } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { slugify } from "../../lib/slug.js";
import { allowedModules } from "../../lib/plans.js";

export async function uniqueSlug(base: string) {
  let slug = slugify(base);
  while (await prisma.tenant.findUnique({ where: { slug } })) slug = `${slugify(base).slice(0, 40)}-${shortCode(4).toLowerCase()}`;
  return slug;
}

interface NewBusiness { businessName: string; currency: string; timezone: string; industry?: string; billed: boolean }

const businessData = (a: NewBusiness, slug: string, userId: string) => ({
  name: a.businessName, slug, currency: a.currency, timezone: a.timezone, industry: a.industry, plan: "GROWTH" as const, modules: allowedModules("GROWTH"),
  billingStatus: a.billed ? ("NONE" as const) : null,
  brand: { create: {} }, memberships: { create: { userId, role: "OWNER" as const } },
});

/** Someone who already signed in with Clerk opening their business. */
export async function createBusinessFor(userId: string, a: NewBusiness) {
  const slug = await uniqueSlug(a.businessName);
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const tenant = await tx.tenant.create({ data: businessData(a, slug, userId) });
    await tx.auditLog.create({ data: { action: "tenant.signup", tenantId: tenant.id, userId, entity: "Tenant", entityId: tenant.id } });
    return tenant;
  });
}

/** A person signing up by themselves: their login, their business, and them as its owner. */
export async function createSelfServeAccount(a: NewBusiness & { name: string; email: string; passwordHash: string }) {
  const slug = await uniqueSlug(a.businessName);
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const user = await tx.user.create({ data: { email: a.email, name: a.name, passwordHash: a.passwordHash } });
    const tenant = await tx.tenant.create({ data: businessData(a, slug, user.id) });
    await tx.auditLog.create({ data: { action: "tenant.signup", tenantId: tenant.id, userId: user.id, entity: "Tenant", entityId: tenant.id } });
    return { user, tenant };
  });
}
