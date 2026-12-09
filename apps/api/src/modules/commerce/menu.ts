import { z } from "zod";
import type { Product } from "../../generated/prisma/client.js";
import { formatMoney } from "../../lib/money.js";
import { prisma } from "../../lib/prisma.js";

/** A size / variant of a menu item, e.g. "12L – serves 15–20 – £65". */
export const ProductOption = z.object({
  label: z.string().min(1).max(60),
  serves: z.string().max(40).optional(),
  priceMinor: z.number().int().min(0),
});
export type ProductOption = z.infer<typeof ProductOption>;
export const ProductOptions = z.array(ProductOption).max(20);

/** Ordering rules a client sets for their storefront. Every field is optional. */
export const StoreSettings = z.object({
  /** Ask for event date, guests, delivery/collection and postcode (caterers, cakes, events). */
  askEventDetails: z.boolean().default(false),
  /** Orders must be placed at least this many days before the event date. */
  minNoticeDays: z.number().int().min(0).max(365).default(0),
  /** Most orders accepted for one date; full dates are shown as unavailable. 0 = no limit. */
  maxOrdersPerDay: z.number().int().min(0).max(1000).default(0),
  /** Deposit asked once an order is confirmed, as a percentage of the total. 0 = none. */
  depositPercent: z.number().int().min(0).max(100).default(0),
  /** Smallest basket accepted, in minor units. */
  minOrderMinor: z.number().int().min(0).default(0),
  deliveryInfo: z.string().max(2000).optional(),
  terms: z.string().max(5000).optional(),
});
export type StoreSettings = z.infer<typeof StoreSettings>;

export function storeSettings(raw: unknown): StoreSettings {
  const parsed = StoreSettings.safeParse(raw ?? {});
  return parsed.success ? parsed.data : StoreSettings.parse({});
}

export function productOptions(p: Pick<Product, "options">): ProductOption[] {
  const parsed = ProductOptions.safeParse(p.options ?? []);
  return parsed.success ? parsed.data : [];
}

/** The unit price for a product, optionally for one of its sizes. Null if the size doesn't exist. */
export function unitPrice(p: Product, option?: string | null): { unitMinor: number; option: ProductOption | null } | null {
  const opts = productOptions(p);
  if (opts.length === 0) return option ? null : { unitMinor: p.priceMinor, option: null };
  const chosen = option ? opts.find((o) => o.label === option) : opts.length === 1 ? opts[0] : undefined;
  return chosen ? { unitMinor: chosen.priceMinor, option: chosen } : null;
}

/** "From £20" when there are several sizes, otherwise the single price. */
export function priceLabel(p: Product): string {
  const opts = productOptions(p);
  if (opts.length > 1) return `From ${formatMoney(Math.min(...opts.map((o) => o.priceMinor)), p.currency)}`;
  return formatMoney(opts[0]?.priceMinor ?? p.priceMinor, p.currency);
}

/** Lowest price, kept in Product.priceMinor so sorting and old screens still work. */
export function fromPrice(options: ProductOption[] | undefined, fallback: number) {
  return options && options.length > 0 ? Math.min(...options.map((o) => o.priceMinor)) : fallback;
}

export type OrderLine = { productId: string; name: string; option: string | null; quantity: number; unitMinor: number };
export const OrderLines = z.array(z.object({
  productId: z.string(), name: z.string(), option: z.string().nullable(), quantity: z.number().int(), unitMinor: z.number().int(),
}));

/** "YYYY-MM-DD" for today in the client's timezone. */
export function todayIn(timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);
export function addDays(day: string, n: number) {
  const d = dayStart(day);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
}

/** Event dates that already have the maximum number of live orders. */
export async function fullDates(tenantId: string, settings: StoreSettings, from: string, days = 120): Promise<string[]> {
  if (!settings.maxOrdersPerDay) return [];
  const rows = await prisma.order.groupBy({
    by: ["eventDate"],
    where: { tenantId, stage: { not: "CANCELLED" }, status: { notIn: ["CANCELLED", "REFUNDED", "FAILED"] }, eventDate: { gte: dayStart(from), lt: dayStart(addDays(from, days)) } },
    _count: { _all: true },
  });
  return rows.filter((r) => r.eventDate && r._count._all >= settings.maxOrdersPerDay).map((r) => isoDay(r.eventDate!)).sort();
}

/** The order written out for WhatsApp, so the client can confirm it in one reply. */
export function orderMessage(args: {
  storeName: string; ref: string; lines: OrderLine[]; totalMinor: number; currency: string;
  customer: { name: string; phone?: string | null }; eventDate?: string | null; guests?: number | null;
  fulfilment?: string | null; postcode?: string | null; notes?: string | null; source?: string | null;
}) {
  const m = (v: number) => formatMoney(v, args.currency);
  const out = [`Hi ${args.storeName}! I'd like to place an order.`, ""];
  for (const l of args.lines) out.push(`• ${l.quantity} × ${l.name}${l.option ? ` (${l.option})` : ""} – ${m(l.unitMinor * l.quantity)}`);
  out.push(`Total: ${m(args.totalMinor)}`, "");
  out.push(`Name: ${args.customer.name}`);
  if (args.customer.phone) out.push(`Phone: ${args.customer.phone}`);
  if (args.eventDate) out.push(`Date needed: ${new Date(`${args.eventDate}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`);
  if (args.guests) out.push(`Guests: ${args.guests}`);
  if (args.fulfilment) out.push(`${args.fulfilment === "DELIVERY" ? "Delivery" : "Collection"}${args.postcode ? ` – ${args.postcode}` : ""}`);
  if (args.notes) out.push(`Notes: ${args.notes}`);
  out.push("", `Order ref: ${args.ref}${args.source ? ` · via ${args.source}` : ""}`);
  return out.join("\n");
}

/** Everything to cook for a date range, added up by dish and size: "3 × Jollof Rice (12L)". */
export async function prepList(tenantId: string, from: string, to: string) {
  const orders = await prisma.order.findMany({
    where: { tenantId, stage: { in: ["NEW", "DEPOSIT_PAID", "CONFIRMED"] }, status: { notIn: ["CANCELLED", "REFUNDED", "FAILED"] }, eventDate: { gte: dayStart(from), lte: dayStart(to) } },
    orderBy: { eventDate: "asc" },
    include: { product: { select: { name: true } } },
  });
  const totals = new Map<string, { name: string; option: string | null; quantity: number; confirmedQuantity: number }>();
  const days = new Map<string, { date: string; orders: number; guests: number }>();
  for (const o of orders) {
    const parsed = OrderLines.safeParse(o.items);
    const lines = parsed.success ? parsed.data : o.product ? [{ name: o.product.name, option: null, quantity: o.quantity }] : [];
    for (const l of lines) {
      const key = `${l.name}|${l.option ?? ""}`;
      const t = totals.get(key) ?? { name: l.name, option: l.option, quantity: 0, confirmedQuantity: 0 };
      t.quantity += l.quantity;
      if (o.stage !== "NEW") t.confirmedQuantity += l.quantity;
      totals.set(key, t);
    }
    const day = isoDay(o.eventDate!);
    const d = days.get(day) ?? { date: day, orders: 0, guests: 0 };
    d.orders += 1;
    d.guests += o.guests ?? 0;
    days.set(day, d);
  }
  return {
    from, to,
    items: [...totals.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.option ?? "").localeCompare(b.option ?? "")),
    days: [...days.values()],
    orders: orders.map((o) => ({ id: o.id, eventDate: isoDay(o.eventDate!), customerName: o.customerName, stage: o.stage, guests: o.guests, fulfilment: o.fulfilment, postcode: o.postcode })),
  };
}
