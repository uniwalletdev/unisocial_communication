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

/** A person signing up by themselves: their login, their business, and them as its owner. */
export async function createSelfServeAccount(a: {
  businessName: string; name: string; email: string; passwordHash: string; currency: string; timezone: string; billed: boolean;
}) {
  const slug = await uniqueSlug(a.businessName);
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const user = await tx.user.create({ data: { email: a.email, name: a.name, passwordHash: a.passwordHash } });
    const tenant = await tx.tenant.create({
      data: {
        name: a.businessName, slug, currency: a.currency, timezone: a.timezone, plan: "GROWTH", modules: allowedModules("GROWTH"),
        billingStatus: a.billed ? "NONE" : null,
        brand: { create: {} }, memberships: { create: { userId: user.id, role: "OWNER" } },
      },
    });
    await tx.auditLog.create({ data: { action: "tenant.signup", tenantId: tenant.id, userId: user.id, entity: "Tenant", entityId: tenant.id } });
    return { user, tenant };
  });
}
