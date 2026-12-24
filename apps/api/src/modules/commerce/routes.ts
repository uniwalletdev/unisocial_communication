import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { config } from "../../config.js";
import { OrderChannel, OrderStage, OrderStatus, PaymentProvider, SocialPlatform } from "../../generated/prisma/enums.js";
import { audit } from "../../lib/audit.js";
import { encrypt, shortCode } from "../../lib/crypto.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { tenantContext } from "../../plugins/auth.js";
import { addDays, fromPrice, prepList, ProductOptions, StoreSettings, storeSettings, todayIn } from "./menu.js";
import { markOrderPaid, orderRef } from "./service.js";

const TenantParams = z.object({ tenantId: z.string() });

const ProductBody = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(5000).nullable().optional(),
  /** Single price. With sizes (options) it is worked out as the lowest size price. */
  priceMinor: z.number().int().min(0).optional(),
  currency: z.string().length(3).optional(),
  imageUrls: z.array(z.url({ protocol: /^https?$/ })).max(10).optional(),
  category: z.string().trim().max(60).nullable().optional(),
  options: ProductOptions.optional(),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  sortOrder: z.number().int().optional(),
  active: z.boolean().optional(),
  externalCheckoutUrl: z.url({ protocol: /^https?$/ }).nullable().optional(),
});

function productData(b: z.infer<typeof ProductBody>, fallbackPrice?: number) {
  const priceMinor = b.options?.length ? fromPrice(b.options, 0) : b.priceMinor ?? fallbackPrice;
  if (priceMinor === undefined) throw badRequest("Give a price, or sizes with prices");
  return { ...b, priceMinor, currency: b.currency?.toUpperCase() };
}

export const commerceRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", app.authenticate);

  // ── Products ──
  app.get("/v1/tenants/:tenantId/products", { schema: { params: TenantParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    return prisma.product.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }] });
  });

  app.post("/v1/tenants/:tenantId/products", { schema: { params: TenantParams, body: ProductBody } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const data = productData(req.body);
    const product = await prisma.product.create({
      data: { ...data, tenantId: ctx.tenant.id, currency: data.currency ?? ctx.tenant.currency },
    });
    await audit({ action: "product.create", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "Product", entityId: product.id });
    return product;
  });

  app.patch("/v1/tenants/:tenantId/products/:productId", {
    schema: { params: TenantParams.extend({ productId: z.string() }), body: ProductBody.partial() },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const existing = await prisma.product.findFirst({ where: { id: req.params.productId, tenantId: ctx.tenant.id } });
    if (!existing) throw notFound("Product");
    const b = req.body;
    const priceMinor = b.options !== undefined ? (b.options.length ? fromPrice(b.options, 0) : b.priceMinor ?? existing.priceMinor) : b.priceMinor;
    return prisma.product.update({
      where: { id: existing.id },
      data: { ...b, priceMinor, currency: b.currency?.toUpperCase() },
    });
  });

  /**
   * Load a whole menu / catalogue at once (onboarding). Items are matched by name:
   * existing ones are updated, new ones created. Nothing is deleted.
   */
  app.post("/v1/tenants/:tenantId/products/import", {
    schema: { params: TenantParams, body: z.object({ products: z.array(ProductBody.extend({ name: z.string().trim().min(1).max(200) })).min(1).max(500) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const existing = await prisma.product.findMany({ where: { tenantId: ctx.tenant.id }, select: { id: true, name: true } });
    const byName = new Map(existing.map((p) => [p.name.toLowerCase(), p.id]));
    let created = 0, updated = 0;
    await prisma.$transaction(async (tx) => {
      for (const [i, raw] of req.body.products.entries()) {
        const data = productData({ sortOrder: i, ...raw });
        const id = byName.get(raw.name.toLowerCase());
        if (id) { await tx.product.update({ where: { id }, data: { ...data, active: data.active ?? true } }); updated++; }
        else {
          const p = await tx.product.create({ data: { ...data, tenantId: ctx.tenant.id, currency: data.currency ?? ctx.tenant.currency } });
          byName.set(raw.name.toLowerCase(), p.id);
          created++;
        }
      }
    });
    await audit({ action: "product.import", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "Product", data: { created, updated } });
    return { created, updated };
  });

  app.delete("/v1/tenants/:tenantId/products/:productId", {
    schema: { params: TenantParams.extend({ productId: z.string() }) },
  }, async (req, reply) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    // Products with orders are archived (kept for reporting), others deleted.
    const p = await prisma.product.findFirst({ where: { id: req.params.productId, tenantId: ctx.tenant.id }, include: { _count: { select: { orders: true } } } });
    if (!p) throw notFound("Product");
    if (p._count.orders > 0) await prisma.product.update({ where: { id: p.id }, data: { active: false } });
    else await prisma.product.delete({ where: { id: p.id } });
    return reply.status(204).send();
  });

  // ── Payment accounts (merchant's own keys, encrypted) ──
  app.get("/v1/tenants/:tenantId/payment-accounts", { schema: { params: TenantParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const accounts = await prisma.paymentAccount.findMany({ where: { tenantId: ctx.tenant.id } });
    return accounts.map(({ secretKeyEnc: _s, ...a }) => a);
  });

  app.put("/v1/tenants/:tenantId/payment-accounts/:provider", {
    schema: {
      params: TenantParams.extend({ provider: z.enum(PaymentProvider) }),
      body: z.object({ secretKey: z.string().min(10), publicKey: z.string().optional(), active: z.boolean().default(true) }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER", module: "SELL" });
    const data = { secretKeyEnc: encrypt(req.body.secretKey), publicKey: req.body.publicKey, active: req.body.active };
    const acc = await prisma.paymentAccount.upsert({
      where: { tenantId_provider: { tenantId: ctx.tenant.id, provider: req.params.provider } },
      create: { tenantId: ctx.tenant.id, provider: req.params.provider, ...data },
      update: data,
    });
    if (req.body.active) {
      // one active provider at a time keeps checkout predictable
      await prisma.paymentAccount.updateMany({ where: { tenantId: ctx.tenant.id, id: { not: acc.id } }, data: { active: false } });
    }
    await audit({ action: "payments.connect", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "PaymentAccount", entityId: acc.id, data: { provider: acc.provider } });
    const { secretKeyEnc: _s, ...safe } = acc;
    return safe;
  });

  app.delete("/v1/tenants/:tenantId/payment-accounts/:provider", {
    schema: { params: TenantParams.extend({ provider: z.enum(PaymentProvider) }) },
  }, async (req, reply) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "OWNER" });
    await prisma.paymentAccount.deleteMany({ where: { tenantId: ctx.tenant.id, provider: req.params.provider } });
    return reply.status(204).send();
  });

  // ── Orders ──
  app.get("/v1/tenants/:tenantId/orders", {
    schema: { params: TenantParams, querystring: z.object({ status: z.enum(OrderStatus).optional(), stage: z.enum(OrderStage).optional(), limit: z.coerce.number().min(1).max(500).default(100) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    const orders = await prisma.order.findMany({
      where: { tenantId: ctx.tenant.id, status: req.query.status, stage: req.query.stage },
      orderBy: { createdAt: "desc" },
      take: req.query.limit,
      include: { product: { select: { id: true, name: true } }, link: { select: { code: true, platform: true, contentItemId: true } } },
    });
    return orders.map((o) => ({ ...o, ref: orderRef(o.id) }));
  });

  /** Record a sale closed in WhatsApp / DM so it still counts in attribution. */
  app.post("/v1/tenants/:tenantId/orders", {
    schema: {
      params: TenantParams,
      body: z.object({
        productId: z.string().optional(),
        channel: z.enum(OrderChannel).default("WHATSAPP"),
        quantity: z.number().int().min(1).default(1),
        amountMinor: z.number().int().min(0).optional(),
        refCode: z.string().optional(), // the "Ref:" code from the WhatsApp message
        customerName: z.string().optional(),
        customerPhone: z.string().optional(),
        customerEmail: z.email().optional(),
        paid: z.boolean().default(true),
      }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER", module: "SELL" });
    const b = req.body;
    const product = b.productId ? await prisma.product.findFirst({ where: { id: b.productId, tenantId: ctx.tenant.id } }) : null;
    if (b.productId && !product) throw notFound("Product");
    const amountMinor = b.amountMinor ?? (product ? product.priceMinor * b.quantity : undefined);
    if (amountMinor === undefined) throw badRequest("amountMinor is required when no product is given");
    const link = b.refCode ? await prisma.trackedLink.findFirst({ where: { code: b.refCode, tenantId: ctx.tenant.id } }) : null;
    const order = await prisma.order.create({
      data: {
        tenantId: ctx.tenant.id, productId: product?.id, linkId: link?.id, channel: b.channel, quantity: b.quantity,
        stage: b.paid ? "DELIVERED" : "NEW", // already dealt with, so it isn't a new order to confirm
        amountMinor, currency: product?.currency ?? ctx.tenant.currency,
        customerName: b.customerName, customerPhone: b.customerPhone, customerEmail: b.customerEmail,
      },
    });
    if (b.paid) await markOrderPaid(order);
    await audit({ action: "order.record", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "Order", entityId: order.id, data: { channel: b.channel } });
    return prisma.order.findUnique({ where: { id: order.id } });
  });

  app.patch("/v1/tenants/:tenantId/orders/:orderId", {
    schema: {
      params: TenantParams.extend({ orderId: z.string() }),
      body: z.object({
        status: z.enum(OrderStatus).optional(),
        stage: z.enum(OrderStage).optional(),
        depositMinor: z.number().int().min(0).nullable().optional(),
        amountMinor: z.number().int().min(0).optional(), // e.g. delivery fee added after confirming
        notes: z.string().max(1000).nullable().optional(),
      }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const order = await prisma.order.findFirst({ where: { id: req.params.orderId, tenantId: ctx.tenant.id } });
    if (!order) throw notFound("Order");
    const { status, ...rest } = req.body;
    const data: Record<string, unknown> = { ...rest };
    if (rest.stage === "CANCELLED" && order.status === "PENDING") data.status = "CANCELLED";
    if (Object.keys(data).length) await prisma.order.update({ where: { id: order.id }, data });
    if (status === "PAID") await markOrderPaid({ ...order, amountMinor: rest.amountMinor ?? order.amountMinor });
    else if (status) await prisma.order.update({ where: { id: order.id }, data: { status } });
    await audit({ action: "order.update", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "Order", entityId: order.id, data: req.body });
    return prisma.order.findUnique({ where: { id: order.id } });
  });

  // ── Kitchen: what to cook ──
  app.get("/v1/tenants/:tenantId/prep-list", {
    schema: { params: TenantParams, querystring: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), days: z.coerce.number().int().min(1).max(60).default(7) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    const from = req.query.from ?? todayIn(ctx.tenant.timezone);
    return prepList(ctx.tenant.id, from, addDays(from, req.query.days - 1));
  });

  // ── Storefront ordering rules ──
  app.get("/v1/tenants/:tenantId/store-settings", { schema: { params: TenantParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    return storeSettings(ctx.tenant.storeSettings);
  });

  app.put("/v1/tenants/:tenantId/store-settings", { schema: { params: TenantParams, body: StoreSettings } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    await prisma.tenant.update({ where: { id: ctx.tenant.id }, data: { storeSettings: req.body } });
    await audit({ action: "store.settings", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "Tenant", entityId: ctx.tenant.id });
    return req.body;
  });

  // ── Tracked links ──
  app.get("/v1/tenants/:tenantId/links", { schema: { params: TenantParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    const links = await prisma.trackedLink.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      include: { product: { select: { name: true } }, contentItem: { select: { title: true } }, _count: { select: { events: true, orders: true } } },
    });
    return links.map((l) => ({ ...l, url: `${config.API_PUBLIC_URL}/l/${l.code}` }));
  });

  /** A custom link, e.g. for a bio, ad or influencer. */
  app.post("/v1/tenants/:tenantId/links", {
    schema: {
      params: TenantParams,
      body: z.object({ productId: z.string().optional(), destination: z.url({ protocol: /^https?$/ }).optional(), platform: z.enum(SocialPlatform).optional() }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    if (req.body.productId && !(await prisma.product.findFirst({ where: { id: req.body.productId, tenantId: ctx.tenant.id } }))) throw notFound("Product");
    const link = await prisma.trackedLink.create({ data: { tenantId: ctx.tenant.id, code: shortCode(), ...req.body } });
    return { ...link, url: `${config.API_PUBLIC_URL}/l/${link.code}` };
  });
};
