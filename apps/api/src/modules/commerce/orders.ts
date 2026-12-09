import type { OrderChannel, Tenant } from "../../generated/prisma/client.js";
import { badRequest } from "../../lib/errors.js";
import { formatMoney } from "../../lib/money.js";
import { prisma } from "../../lib/prisma.js";
import { addDays, dayStart, fullDates, storeSettings, todayIn, unitPrice, type OrderLine } from "./menu.js";

export type BasketItem = { productId: string; option?: string | null; quantity: number };

export type OrderInput = {
  items: BasketItem[];
  customer: { name: string; phone?: string | null; email?: string | null };
  eventDate?: string | null;
  guests?: number | null;
  fulfilment?: "DELIVERY" | "COLLECTION" | null;
  postcode?: string | null;
  notes?: string | null;
  channel: OrderChannel;
  linkId?: string | null;
  conversationId?: string | null;
};

/** Prices a basket against the live menu. Throws a customer-readable error if something is off. */
export async function priceBasket(t: Tenant, items: BasketItem[]) {
  const products = await prisma.product.findMany({ where: { tenantId: t.id, active: true, id: { in: items.map((i) => i.productId) } } });
  const lines: OrderLine[] = items.map((i) => {
    const product = products.find((p) => p.id === i.productId);
    if (!product) throw badRequest("Something in your order is no longer available – please look at the menu again");
    const price = unitPrice(product, i.option);
    if (!price) throw badRequest(`Choose a size for ${product.name}`);
    return { productId: product.id, name: product.name, option: price.option?.label ?? null, quantity: i.quantity, unitMinor: price.unitMinor };
  });
  const totalMinor = lines.reduce((sum, l) => sum + l.unitMinor * l.quantity, 0);
  return { lines, totalMinor, currency: products[0]?.currency ?? t.currency };
}

/** Checks a date against the notice period and fully-booked days. Returns an error message, or null if fine. */
export async function dateProblem(t: Tenant, day: string): Promise<string | null> {
  const settings = storeSettings(t.storeSettings);
  const earliest = addDays(todayIn(t.timezone), settings.minNoticeDays);
  if (day < earliest) {
    return settings.minNoticeDays
      ? `Orders need at least ${settings.minNoticeDays} days' notice – the earliest date is ${prettyDay(earliest)}`
      : "That date has passed";
  }
  if ((await fullDates(t.id, settings, day, 1)).includes(day)) return "That date is fully booked – please choose another";
  return null;
}

export const prettyDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The one place an order is checked against the client's rules and saved – used by the shop page and the chat assistant. */
export async function placeOrder(t: Tenant, input: OrderInput) {
  const settings = storeSettings(t.storeSettings);
  const { lines, totalMinor, currency } = await priceBasket(t, input.items);
  if (lines.length === 0) throw badRequest("Your order is empty");
  if (settings.minOrderMinor && totalMinor < settings.minOrderMinor) throw badRequest(`The minimum order is ${formatMoney(settings.minOrderMinor, t.currency)}`);
  if (settings.askEventDetails) {
    if (!input.eventDate) throw badRequest("Choose the date you need the food");
    if (!input.fulfilment) throw badRequest("Choose delivery or collection");
    if (input.fulfilment === "DELIVERY" && !input.postcode) throw badRequest("Add the delivery postcode");
  }
  if (input.eventDate) {
    const problem = await dateProblem(t, input.eventDate);
    if (problem) throw badRequest(problem);
  }
  const order = await prisma.order.create({
    data: {
      tenantId: t.id, linkId: input.linkId, channel: input.channel, status: "PENDING", stage: "NEW",
      productId: lines.length === 1 ? lines[0]!.productId : null,
      quantity: lines.reduce((n, l) => n + l.quantity, 0), items: lines, amountMinor: totalMinor, currency,
      customerName: input.customer.name, customerPhone: input.customer.phone, customerEmail: input.customer.email,
      eventDate: input.eventDate ? dayStart(input.eventDate) : null, guests: input.guests, fulfilment: input.fulfilment,
      postcode: input.postcode?.toUpperCase() ?? null, notes: input.notes || null, conversationId: input.conversationId,
    },
  });
  return { order, lines, totalMinor, currency };
}
