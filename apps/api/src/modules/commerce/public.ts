import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyPluginAsyncZod, ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { config } from "../../config.js";
import type { Tenant } from "../../generated/prisma/client.js";
import { decrypt } from "../../lib/crypto.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { formatMoney } from "../../lib/money.js";
import { prisma } from "../../lib/prisma.js";
import { fullDates, orderMessage, priceLabel, productOptions, storeSettings, todayIn, addDays, dayStart, unitPrice, type OrderLine } from "./menu.js";
import { createCheckout } from "./payments.js";
import { markOrderPaid, orderRef, reconcileOrder, whatsappUrl } from "./service.js";

async function storeBySlug(slug: string): Promise<Tenant> {
  const t = await prisma.tenant.findUnique({ where: { slug } });
  if (!t || t.status === "ARCHIVED" || t.status === "PAUSED" || !t.modules.includes("SELL")) throw notFound("Store");
  return t;
}

async function linkByRef(tenantId: string, ref?: string) {
  return ref ? prisma.trackedLink.findFirst({ where: { code: ref, tenantId } }) : null;
}

function ua(req: { headers: Record<string, string | string[] | undefined> }) {
  return { userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300) || null, referrer: String(req.headers["referer"] ?? "").slice(0, 500) || null };
}

/** Unauthenticated, customer-facing endpoints. */
export const publicRoutes: FastifyPluginAsyncZod = async (app) => {
  /** Tracked short link used in posts → storefront product page (or custom destination). */
  app.get("/l/:code", { schema: { params: z.object({ code: z.string().max(32) }) } }, async (req, reply) => {
    const link = await prisma.trackedLink.findUnique({ where: { code: req.params.code }, include: { tenant: true } });
    if (!link) return reply.redirect(config.WEB_PUBLIC_URL);
    await prisma.trackingEvent.create({ data: { tenantId: link.tenantId, type: "LINK_CLICK", linkId: link.id, productId: link.productId, ...ua(req) } });
    if (link.destination) return reply.redirect(link.destination);
    const base = `${config.WEB_PUBLIC_URL}/s/${link.tenant.slug}`;
    return reply.redirect(link.productId ? `${base}/p/${link.productId}?ref=${link.code}` : `${base}?ref=${link.code}`);
  });

  app.get("/v1/public/stores/:slug", { schema: { params: z.object({ slug: z.string() }) } }, async (req) => {
    const t = await storeBySlug(req.params.slug);
    const [brand, products, payment] = await Promise.all([
      prisma.brandProfile.findUnique({ where: { tenantId: t.id } }),
      prisma.product.findMany({ where: { tenantId: t.id, active: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
      prisma.paymentAccount.findFirst({ where: { tenantId: t.id, active: true } }),
    ]);
    const settings = storeSettings(t.storeSettings);
    const today = todayIn(t.timezone);
    return {
      name: t.name,
      slug: t.slug,
      currency: t.currency,
      description: brand?.description ?? null,
      logoUrl: brand?.logoUrl ?? null,
      primaryColor: brand?.primaryColor ?? null,
      whatsappEnabled: Boolean(t.whatsappNumber),
      ordering: {
        askEventDetails: settings.askEventDetails,
        minNoticeDays: settings.minNoticeDays,
        earliestDate: addDays(today, settings.minNoticeDays),
        fullDates: settings.askEventDetails ? await fullDates(t.id, settings, today) : [],
        depositPercent: settings.depositPercent,
        minOrderMinor: settings.minOrderMinor,
        minOrder: settings.minOrderMinor ? formatMoney(settings.minOrderMinor, t.currency) : null,
        deliveryInfo: settings.deliveryInfo ?? null,
        terms: settings.terms ?? null,
      },
      products: products.map((p) => ({
        id: p.id, name: p.name, description: p.description, imageUrls: p.imageUrls, priceMinor: p.priceMinor, currency: p.currency,
        price: priceLabel(p),
        category: p.category,
        allergens: p.allergens,
        options: productOptions(p).map((o) => ({ ...o, price: formatMoney(o.priceMinor, p.currency) })),
        canCheckout: Boolean(payment || p.externalCheckoutUrl),
      })),
    };
  });

  app.post("/v1/public/stores/:slug/events", {
    config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    schema: {
      params: z.object({ slug: z.string() }),
      body: z.object({ type: z.enum(["STORE_VIEW", "PRODUCT_VIEW"]), productId: z.string().optional(), ref: z.string().optional() }),
    },
  }, async (req, reply) => {
    const t = await storeBySlug(req.params.slug);
    const link = await linkByRef(t.id, req.body.ref);
    const product = req.body.productId ? await prisma.product.findFirst({ where: { id: req.body.productId, tenantId: t.id } }) : null;
    await prisma.trackingEvent.create({ data: { tenantId: t.id, type: req.body.type, productId: product?.id, linkId: link?.id, ...ua(req) } });
    return reply.status(204).send();
  });

  /** "Chat to buy" → WhatsApp with a pre-filled message carrying the attribution ref. */
  app.post("/v1/public/stores/:slug/whatsapp", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    schema: {
      params: z.object({ slug: z.string() }),
      body: z.object({ productId: z.string().optional(), option: z.string().max(60).optional(), quantity: z.number().int().min(1).max(999).default(1), ref: z.string().optional() }),
    },
  }, async (req) => {
    const t = await storeBySlug(req.params.slug);
    if (!t.whatsappNumber) throw badRequest("This store doesn't take WhatsApp orders");
    const product = req.body.productId ? await prisma.product.findFirst({ where: { id: req.body.productId, tenantId: t.id, active: true } }) : null;
    const link = await linkByRef(t.id, req.body.ref);
    await prisma.trackingEvent.create({ data: { tenantId: t.id, type: "WHATSAPP_CLICK", productId: product?.id, linkId: link?.id, ...ua(req) } });
    const price = product ? unitPrice(product, req.body.option) : null;
    const msg = product
      ? `Hi ${t.name}! I'd like to order ${req.body.quantity} × ${product.name}${price?.option ? ` (${price.option.label})` : ""} (${formatMoney(price?.unitMinor ?? product.priceMinor, product.currency)} each).`
      : `Hi ${t.name}! I'd like to place an order.`;
    return { url: whatsappUrl(t.whatsappNumber, link ? `${msg}\nRef: ${link.code}` : msg) };
  });

  /** Pay on the platform → order + checkout session on the merchant's own payment account. */
  app.post("/v1/public/stores/:slug/checkout", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    schema: {
      params: z.object({ slug: z.string() }),
      body: z.object({
        productId: z.string(),
        option: z.string().max(60).optional(),
        quantity: z.number().int().min(1).max(999).default(1),
        customer: z.object({ name: z.string().min(1).max(120), email: z.email(), phone: z.string().max(30).optional() }),
        ref: z.string().optional(),
      }),
    },
  }, async (req) => {
    const t = await storeBySlug(req.params.slug);
    const product = await prisma.product.findFirst({ where: { id: req.body.productId, tenantId: t.id, active: true } });
    if (!product) throw notFound("Product");
    const price = unitPrice(product, req.body.option);
    if (!price) throw badRequest("Choose a size");
    const link = await linkByRef(t.id, req.body.ref);
    const account = await prisma.paymentAccount.findFirst({ where: { tenantId: t.id, active: true } });

    await prisma.trackingEvent.create({ data: { tenantId: t.id, type: "CHECKOUT_START", productId: product.id, linkId: link?.id, ...ua(req) } });

    if (!account) {
      if (product.externalCheckoutUrl) return { checkoutUrl: product.externalCheckoutUrl, orderId: null };
      throw badRequest("Online payment isn't set up for this store – use WhatsApp to order");
    }
    const order = await prisma.order.create({
      data: {
        tenantId: t.id, productId: product.id, linkId: link?.id, channel: "CHECKOUT", quantity: req.body.quantity,
        amountMinor: price.unitMinor * req.body.quantity, currency: product.currency, provider: account.provider,
        items: [{ productId: product.id, name: product.name, option: price.option?.label ?? null, quantity: req.body.quantity, unitMinor: price.unitMinor }],
        customerName: req.body.customer.name, customerEmail: req.body.customer.email, customerPhone: req.body.customer.phone,
      },
    });
    const back = `${config.WEB_PUBLIC_URL}/s/${t.slug}/order/${order.id}`;
    const session = await createCheckout(account.provider, decrypt(account.secretKeyEnc), {
      order, product, email: req.body.customer.email, name: req.body.customer.name, phone: req.body.customer.phone,
      successUrl: back, cancelUrl: `${config.WEB_PUBLIC_URL}/s/${t.slug}/p/${product.id}`,
    });
    await prisma.order.update({ where: { id: order.id }, data: { providerRef: session.providerRef } });
    return { checkoutUrl: session.checkoutUrl, orderId: order.id };
  });

  /**
   * Basket → saved order → WhatsApp with the whole order written out.
   * The order is saved first, so it is never lost if the customer doesn't press send.
   */
  app.post("/v1/public/stores/:slug/orders", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    schema: {
      params: z.object({ slug: z.string() }),
      body: z.object({
        items: z.array(z.object({ productId: z.string(), option: z.string().max(60).optional(), quantity: z.number().int().min(1).max(999) })).min(1).max(50),
        customer: z.object({ name: z.string().trim().min(1).max(120), phone: z.string().trim().min(5).max(30), email: z.email().optional() }),
        eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        guests: z.number().int().min(1).max(100000).optional(),
        fulfilment: z.enum(["DELIVERY", "COLLECTION"]).optional(),
        postcode: z.string().trim().max(20).optional(),
        notes: z.string().trim().max(1000).optional(),
        ref: z.string().optional(),
        source: z.string().max(30).optional(), // ?src=ig on links that aren't tracked links
      }),
    },
  }, async (req) => {
    const t = await storeBySlug(req.params.slug);
    if (!t.whatsappNumber) throw badRequest("This store doesn't take WhatsApp orders");
    const b = req.body;
    const settings = storeSettings(t.storeSettings);

    const products = await prisma.product.findMany({ where: { tenantId: t.id, active: true, id: { in: b.items.map((i) => i.productId) } } });
    const lines: OrderLine[] = b.items.map((i) => {
      const product = products.find((p) => p.id === i.productId);
      if (!product) throw badRequest("Something in your basket is no longer available – please refresh the menu");
      const price = unitPrice(product, i.option);
      if (!price) throw badRequest(`Choose a size for ${product.name}`);
      return { productId: product.id, name: product.name, option: price.option?.label ?? null, quantity: i.quantity, unitMinor: price.unitMinor };
    });
    const totalMinor = lines.reduce((sum, l) => sum + l.unitMinor * l.quantity, 0);
    if (settings.minOrderMinor && totalMinor < settings.minOrderMinor) throw badRequest(`The minimum order is ${formatMoney(settings.minOrderMinor, t.currency)}`);

    if (settings.askEventDetails) {
      if (!b.eventDate) throw badRequest("Choose the date you need the food");
      if (!b.fulfilment) throw badRequest("Choose delivery or collection");
      if (b.fulfilment === "DELIVERY" && !b.postcode) throw badRequest("Add the delivery postcode");
    }
    if (b.eventDate) {
      const earliest = addDays(todayIn(t.timezone), settings.minNoticeDays);
      if (b.eventDate < earliest) throw badRequest(settings.minNoticeDays ? `Orders need at least ${settings.minNoticeDays} days' notice – the earliest date is ${earliest}` : "That date has passed");
      if ((await fullDates(t.id, settings, b.eventDate, 1)).includes(b.eventDate)) throw badRequest("That date is fully booked – please choose another");
    }

    const link = await linkByRef(t.id, b.ref);
    const currency = products[0]?.currency ?? t.currency;
    const order = await prisma.order.create({
      data: {
        tenantId: t.id, linkId: link?.id, channel: "WHATSAPP", status: "PENDING", stage: "NEW",
        productId: lines.length === 1 ? lines[0]!.productId : null,
        quantity: lines.reduce((n, l) => n + l.quantity, 0), items: lines, amountMinor: totalMinor, currency,
        customerName: b.customer.name, customerPhone: b.customer.phone, customerEmail: b.customer.email,
        eventDate: b.eventDate ? dayStart(b.eventDate) : null, guests: b.guests, fulfilment: b.fulfilment,
        postcode: b.postcode?.toUpperCase(), notes: [b.notes, b.source && !link ? `Source: ${b.source}` : null].filter(Boolean).join("\n") || null,
      },
    });
    await prisma.trackingEvent.create({ data: { tenantId: t.id, type: "WHATSAPP_CLICK", orderId: order.id, linkId: link?.id, productId: order.productId, ...ua(req) } });

    const ref = orderRef(order.id);
    const message = orderMessage({
      storeName: t.name, ref: link ? `${ref} · ${link.code}` : ref, lines, totalMinor, currency, customer: b.customer,
      eventDate: b.eventDate, guests: b.guests, fulfilment: b.fulfilment, postcode: b.postcode?.toUpperCase(), notes: b.notes,
      source: link ? null : b.source,
    });
    return { orderId: order.id, ref, total: formatMoney(totalMinor, currency), url: whatsappUrl(t.whatsappNumber, message) };
  });

  /** Customer returns from the payment page → confirm with the provider. */
  app.get("/v1/public/stores/:slug/orders/:orderId", {
    schema: { params: z.object({ slug: z.string(), orderId: z.string() }) },
  }, async (req) => {
    const t = await storeBySlug(req.params.slug);
    const order = await prisma.order.findFirst({ where: { id: req.params.orderId, tenantId: t.id }, include: { product: { select: { name: true } } } });
    if (!order) throw notFound("Order");
    if (order.status === "PENDING") await reconcileOrder(t, order).catch((e) => req.log.warn({ err: e }, "verify failed"));
    const fresh = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    return {
      id: fresh.id, status: fresh.status, product: order.product?.name ?? null, quantity: fresh.quantity,
      amount: formatMoney(fresh.amountMinor, fresh.currency), whatsappEnabled: Boolean(t.whatsappNumber),
    };
  });

  // Webhooks need the raw body for signature checks.
  await app.register(async (instance) => {
    const hooks = instance.withTypeProvider<ZodTypeProvider>();
    hooks.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

    /** Paystack signs with HMAC-SHA512 of the body using the merchant's secret key. */
    hooks.post("/v1/webhooks/paystack/:tenantId", { schema: { params: z.object({ tenantId: z.string() }) } }, async (req, reply) => {
      const account = await prisma.paymentAccount.findUnique({ where: { tenantId_provider: { tenantId: req.params.tenantId, provider: "PAYSTACK" } } });
      const raw = req.body as Buffer;
      const sig = String(req.headers["x-paystack-signature"] ?? "");
      if (!account || !Buffer.isBuffer(raw)) return reply.status(400).send();
      const expected = createHmac("sha512", decrypt(account.secretKeyEnc)).update(raw).digest("hex");
      if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return reply.status(401).send();
      const event = JSON.parse(raw.toString("utf8"));
      if (event.event === "charge.success") {
        const order = await prisma.order.findFirst({ where: { tenantId: req.params.tenantId, providerRef: event.data?.reference } });
        if (order && event.data?.amount >= order.amountMinor) await markOrderPaid(order);
      }
      return reply.status(200).send({ ok: true });
    });
  });
};
