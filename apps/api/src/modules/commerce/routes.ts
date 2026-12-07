import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { config } from "../../config.js";
import { OrderChannel, OrderStatus, PaymentProvider, SocialPlatform } from "../../generated/prisma/enums.js";
import { audit } from "../../lib/audit.js";
import { encrypt, shortCode } from "../../lib/crypto.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { tenantContext } from "../../plugins/auth.js";
import { markOrderPaid } from "./service.js";

const TenantParams = z.object({ tenantId: z.string() });

const ProductBody = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(5000).nullable().optional(),
  priceMinor: z.number().int().min(0),
  currency: z.string().length(3).optional(),
  imageUrls: z.array(z.string().url()).max(10).optional(),
  active: z.boolean().optional(),
  externalCheckoutUrl: z.string().url().nullable().optional(),
});

export const commerceRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", app.authenticate);

  // ── Products ──
  app.get("/v1/tenants/:tenantId/products", { schema: { params: TenantParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    return prisma.product.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: { createdAt: "desc" } });
  });

  app.post("/v1/tenants/:tenantId/products", { schema: { params: TenantParams, body: ProductBody } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const product = await prisma.product.create({
      data: { ...req.body, tenantId: ctx.tenant.id, currency: (req.body.currency ?? ctx.tenant.currency).toUpperCase() },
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
    return prisma.product.update({
      where: { id: existing.id },
      data: { ...req.body, currency: req.body.currency?.toUpperCase() },
    });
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
    schema: { params: TenantParams, querystring: z.object({ status: z.enum(OrderStatus).optional(), limit: z.coerce.number().min(1).max(500).default(100) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    return prisma.order.findMany({
      where: { tenantId: ctx.tenant.id, status: req.query.status },
      orderBy: { createdAt: "desc" },
      take: req.query.limit,
      include: { product: { select: { id: true, name: true } }, link: { select: { code: true, platform: true, contentItemId: true } } },
    });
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
        amountMinor, currency: product?.currency ?? ctx.tenant.currency,
        customerName: b.customerName, customerPhone: b.customerPhone, customerEmail: b.customerEmail,
      },
    });
    if (b.paid) await markOrderPaid(order);
    await audit({ action: "order.record", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "Order", entityId: order.id, data: { channel: b.channel } });
    return prisma.order.findUnique({ where: { id: order.id } });
  });

  app.patch("/v1/tenants/:tenantId/orders/:orderId", {
    schema: { params: TenantParams.extend({ orderId: z.string() }), body: z.object({ status: z.enum(OrderStatus) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const order = await prisma.order.findFirst({ where: { id: req.params.orderId, tenantId: ctx.tenant.id } });
    if (!order) throw notFound("Order");
    if (req.body.status === "PAID") await markOrderPaid(order);
    else await prisma.order.update({ where: { id: order.id }, data: { status: req.body.status } });
    await audit({ action: "order.status", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "Order", entityId: order.id, data: { status: req.body.status } });
    return prisma.order.findUnique({ where: { id: order.id } });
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
      body: z.object({ productId: z.string().optional(), destination: z.string().url().optional(), platform: z.enum(SocialPlatform).optional() }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    if (req.body.productId && !(await prisma.product.findFirst({ where: { id: req.body.productId, tenantId: ctx.tenant.id } }))) throw notFound("Product");
    const link = await prisma.trackedLink.create({ data: { tenantId: ctx.tenant.id, code: shortCode(), ...req.body } });
    return { ...link, url: `${config.API_PUBLIC_URL}/l/${link.code}` };
  });
};
