/**
 * The chat ordering assistant. One engine for WhatsApp and Instagram DMs:
 * it reads what the customer tapped or typed, moves them through
 * menu → size → quantity → basket → date / delivery / name → confirm,
 * and places the order with the same rules as the shop page.
 *
 * It only produces text + choices; channels.ts turns those into WhatsApp
 * buttons/lists or Instagram quick replies.
 */
import type { ChatChannel, Product, Tenant } from "../../generated/prisma/client.js";
import { AppError } from "../../lib/errors.js";
import { formatMoney } from "../../lib/money.js";
import { prisma } from "../../lib/prisma.js";
import { addDays, productOptions, storeSettings, todayIn, unitPrice } from "../commerce/menu.js";
import { dateProblem, placeOrder, prettyDay, priceBasket, type BasketItem } from "../commerce/orders.js";
import { orderRef } from "../commerce/service.js";

export type Choice = { id: string; title: string; description?: string };
export type Reply = { text: string; choices?: Choice[] };
export type Incoming = { text?: string | null; choiceId?: string | null };

type Step = "idle" | "browse" | "size" | "qty" | "date" | "guests" | "fulfilment" | "postcode" | "name" | "phone" | "notes" | "confirm";

export type BotState = {
  step: Step;
  basket: BasketItem[];
  productId?: string;
  option?: string | null;
  category?: number | null;
  eventDate?: string;
  guests?: number | null;
  fulfilment?: "DELIVERY" | "COLLECTION";
  postcode?: string;
  name?: string;
  phone?: string;
  notes?: string | null;
  /** ids of the choices last offered, so "2" means the second option. */
  offered?: string[];
};

export type BotConversation = { id: string; channel: ChatChannel; customerName: string | null; customerPhone: string | null };
export type BotResult = { replies: Reply[]; state: BotState; handoff?: boolean; orderId?: string };

const PAGE = 8;
const FREE_TEXT: Step[] = ["date", "guests", "postcode", "name", "phone", "notes", "qty"];

export function freshState(): BotState {
  return { step: "idle", basket: [] };
}

export function readState(raw: unknown): BotState {
  const s = raw as BotState | null;
  return s && typeof s === "object" && Array.isArray(s.basket) ? s : freshState();
}

// ───────────── parsing helpers ─────────────

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function validDay(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** "24/12", "24 Dec", "December 24th 2026", "2026-12-24", "tomorrow" → "YYYY-MM-DD" (UK day-first). */
export function parseDay(input: string, today: string): string | null {
  const t = input.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ");
  if (t === "today") return today;
  if (t === "tomorrow") return addDays(today, 1);
  const thisYear = Number(today.slice(0, 4));
  const withYear = (y: number | null, m: number, d: number) => {
    if (y !== null) return validDay(y < 100 ? 2000 + y : y, m, d);
    const guess = validDay(thisYear, m, d);
    return guess && guess >= today ? guess : validDay(thisYear + 1, m, d);
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return validDay(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(t);
  if (m) return withYear(m[3] ? +m[3] : null, +m[2]!, +m[1]!);
  const monthOf = (w: string) => MONTHS.indexOf(w.slice(0, 3)) + 1;
  m = /^(?:[a-z]+day )?(\d{1,2})(?:st|nd|rd|th)? (?:of )?([a-z]+)\.?(?: (\d{4}))?$/.exec(t);
  if (m && monthOf(m[2]!)) return withYear(m[3] ? +m[3] : null, monthOf(m[2]!), +m[1]!);
  m = /^(?:[a-z]+day )?([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(t);
  if (m && monthOf(m[1]!)) return withYear(m[3] ? +m[3] : null, monthOf(m[1]!), +m[2]!);
  return null;
}

const firstNumber = (s: string) => {
  const m = /\d+/.exec(s.replace(/,/g, ""));
  return m ? Number(m[0]) : null;
};

const UK_POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i;

// ───────────── the engine ─────────────

type Ctx = {
  tenant: Tenant;
  conv: BotConversation;
  products: Product[];
  state: BotState;
  replies: Reply[];
  handoff?: boolean;
  orderId?: string;
};

const money = (c: Ctx, minor: number) => formatMoney(minor, c.tenant.currency);

function say(c: Ctx, text: string, choices?: Choice[]) {
  c.replies.push({ text, choices });
  c.state.offered = choices?.map((x) => x.id);
}

function categories(products: Product[]): string[] {
  const out: string[] = [];
  for (const p of products) {
    const cat = p.category?.trim() || "More";
    if (!out.includes(cat)) out.push(cat);
  }
  return out;
}

function basketCount(s: BotState) {
  return s.basket.reduce((n, i) => n + i.quantity, 0);
}

function mainChoices(c: Ctx): Choice[] {
  const n = basketCount(c.state);
  return [
    { id: "menu", title: "See the menu" },
    ...(n ? [{ id: "basket", title: `My order (${n})` }] : []),
    { id: "human", title: "Talk to a person" },
  ];
}

function welcome(c: Ctx, prefix?: string) {
  const settings = storeSettings(c.tenant.storeSettings);
  const first = c.conv.customerName?.split(" ")[0];
  const lines = [
    prefix ?? `Hi${first ? ` ${first}` : ""}! 👋 Welcome to *${c.tenant.name}*.`,
    "I can take your order right here in the chat.",
  ];
  if (settings.minNoticeDays) lines.push(`Please order at least ${settings.minNoticeDays} day${settings.minNoticeDays === 1 ? "" : "s"} ahead.`);
  c.state.step = "idle";
  say(c, lines.join("\n"), mainChoices(c));
}

function showMenu(c: Ctx) {
  if (c.products.length === 0) {
    say(c, "Sorry, the menu isn't available right now. Someone will reply to you here shortly.", [{ id: "human", title: "Talk to a person" }]);
    return;
  }
  const cats = categories(c.products);
  c.state.step = "browse";
  if (cats.length <= 1) return showDishes(c, null, 0);
  c.state.category = null;
  say(c, "What would you like? Choose a section 👇", cats.slice(0, 10).map((cat, i) => ({
    id: `cat:${i}`, title: cat, description: `${c.products.filter((p) => (p.category?.trim() || "More") === cat).length} dishes`,
  })));
}

function dishLine(p: Product) {
  const opts = productOptions(p);
  if (opts.length > 1) return `From ${formatMoney(Math.min(...opts.map((o) => o.priceMinor)), p.currency)}`;
  const o = opts[0];
  return [o?.serves ? `Serves ${o.serves}` : null, formatMoney(o?.priceMinor ?? p.priceMinor, p.currency)].filter(Boolean).join(" · ");
}

function showDishes(c: Ctx, category: number | null, page: number) {
  const cats = categories(c.products);
  const list = category === null ? c.products : c.products.filter((p) => (p.category?.trim() || "More") === cats[category]);
  const slice = list.slice(page * PAGE, page * PAGE + PAGE);
  const choices: Choice[] = slice.map((p) => ({ id: `dish:${p.id}`, title: p.name, description: dishLine(p) }));
  if (list.length > (page + 1) * PAGE) choices.push({ id: `page:${category ?? "all"}:${page + 1}`, title: "More dishes ➡️" });
  if (cats.length > 1) choices.push({ id: "menu", title: "⬅️ Other sections" });
  c.state.step = "browse";
  c.state.category = category;
  say(c, category === null ? "Here's the menu – tap a dish 👇" : `*${cats[category]}* – tap a dish 👇`, choices);
}

function showDish(c: Ctx, p: Product) {
  c.state.productId = p.id;
  c.state.option = null;
  const opts = productOptions(p);
  const info = [`*${p.name}*`];
  if (p.description) info.push(p.description);
  if (p.allergens.length) info.push(`Allergens: ${p.allergens.join(", ")}`);
  if (opts.length > 1) {
    c.state.step = "size";
    info.push("", "Which size?");
    say(c, info.join("\n"), [
      ...opts.slice(0, 9).map((o, i) => ({
        id: `size:${i}`, title: o.label, description: [o.serves ? `Serves ${o.serves}` : null, formatMoney(o.priceMinor, p.currency)].filter(Boolean).join(" · "),
      })),
      { id: "menu", title: "⬅️ Back to menu" },
    ]);
    return;
  }
  c.state.option = opts[0]?.label ?? null;
  info.push(dishLine(p));
  askQty(c, p, info.join("\n"));
}

function askQty(c: Ctx, p: Product, intro?: string) {
  c.state.step = "qty";
  const label = `${p.name}${c.state.option ? ` (${c.state.option})` : ""}`;
  say(c, [intro, `How many ${label} would you like? Tap below or type a number.`].filter(Boolean).join("\n\n"), [
    { id: "qty:1", title: "1" }, { id: "qty:2", title: "2" }, { id: "qty:3", title: "3" },
  ]);
}

async function addToBasket(c: Ctx, quantity: number) {
  const p = c.products.find((x) => x.id === c.state.productId);
  if (!p) return showMenu(c);
  const price = unitPrice(p, c.state.option);
  if (!price) return showDish(c, p);
  const existing = c.state.basket.find((i) => i.productId === p.id && (i.option ?? null) === (c.state.option ?? null));
  if (existing) existing.quantity += quantity;
  else c.state.basket.push({ productId: p.id, option: c.state.option ?? null, quantity });
  const { totalMinor } = await priceBasket(c.tenant, c.state.basket);
  c.state.step = "idle";
  say(c, `Added ✅ ${quantity} × ${p.name}${c.state.option ? ` (${c.state.option})` : ""} – ${money(c, price.unitMinor * quantity)}\nYour order so far: *${money(c, totalMinor)}*`, [
    { id: "checkout", title: "Checkout" },
    { id: "menu", title: "Add more food" },
    { id: "basket", title: "See my order" },
  ]);
}

async function basketText(c: Ctx) {
  const { lines, totalMinor } = await priceBasket(c.tenant, c.state.basket);
  return { text: [...lines.map((l) => `• ${l.quantity} × ${l.name}${l.option ? ` (${l.option})` : ""} – ${money(c, l.unitMinor * l.quantity)}`), `Total: *${money(c, totalMinor)}*`].join("\n"), totalMinor };
}

async function showBasket(c: Ctx) {
  if (c.state.basket.length === 0) {
    say(c, "Your order is empty.", [{ id: "menu", title: "See the menu" }]);
    return;
  }
  const { text } = await basketText(c);
  c.state.step = "idle";
  say(c, `🧾 *Your order*\n${text}`, [
    { id: "checkout", title: "Checkout" },
    { id: "menu", title: "Add more food" },
    { id: "clear", title: "Empty my order" },
  ]);
}

/** Ask for whatever the order still needs, or show the summary to confirm. */
async function nextCheckoutStep(c: Ctx) {
  const s = c.state;
  const settings = storeSettings(c.tenant.storeSettings);
  if (s.basket.length === 0) return showBasket(c);
  if (settings.askEventDetails) {
    if (!s.eventDate) {
      s.step = "date";
      const earliest = addDays(todayIn(c.tenant.timezone), settings.minNoticeDays);
      return say(c, `📅 What date do you need the food?\nType it like *24/12* or *24 December*.\nThe earliest date I can take is ${prettyDay(earliest)}.`);
    }
    if (s.guests === undefined) {
      s.step = "guests";
      return say(c, "👥 Roughly how many guests? Type a number.", [{ id: "guests:none", title: "Not sure yet" }]);
    }
    if (!s.fulfilment) {
      s.step = "fulfilment";
      return say(c, ["🚚 Delivery or collection?", settings.deliveryInfo].filter(Boolean).join("\n"), [
        { id: "deliv", title: "Delivery" }, { id: "collect", title: "Collection" },
      ]);
    }
    if (s.fulfilment === "DELIVERY" && !s.postcode) {
      s.step = "postcode";
      return say(c, "📍 What's the delivery postcode?");
    }
  }
  if (!s.name) {
    s.step = "name";
    const profile = c.conv.customerName?.trim();
    return say(c, "What name should we put the order under?", profile ? [{ id: "usename", title: `Use ${profile}`.slice(0, 20) }] : undefined);
  }
  if (!s.phone && !c.conv.customerPhone) {
    s.step = "phone";
    return say(c, "📞 What's the best phone number to reach you on?");
  }
  if (s.notes === undefined) {
    s.step = "notes";
    return say(c, "Anything else we should know? Allergies, spice level, delivery time…\nType it, or tap *No notes*.", [{ id: "nonotes", title: "No notes" }]);
  }
  const { text } = await basketText(c);
  const details = [
    `Name: ${s.name}`,
    `Phone: ${s.phone ?? c.conv.customerPhone}`,
    s.eventDate ? `Date: ${prettyDay(s.eventDate)}` : null,
    s.guests ? `Guests: ${s.guests}` : null,
    s.fulfilment ? `${s.fulfilment === "DELIVERY" ? "Delivery" : "Collection"}${s.postcode ? ` – ${s.postcode}` : ""}` : null,
    s.notes ? `Notes: ${s.notes}` : null,
  ].filter(Boolean);
  s.step = "confirm";
  say(c, `Please check your order 👇\n\n${text}\n\n${details.join("\n")}`, [
    { id: "confirm", title: "✅ Place order" },
    { id: "change", title: "Change details" },
    { id: "cancel", title: "Cancel" },
  ]);
}

async function checkout(c: Ctx) {
  const settings = storeSettings(c.tenant.storeSettings);
  if (c.state.basket.length === 0) return showBasket(c);
  const { totalMinor } = await priceBasket(c.tenant, c.state.basket);
  if (settings.minOrderMinor && totalMinor < settings.minOrderMinor) {
    c.state.step = "idle";
    return say(c, `The minimum order is ${money(c, settings.minOrderMinor)} – you're at ${money(c, totalMinor)}. Add a little more?`, [
      { id: "menu", title: "Add more food" }, { id: "basket", title: "See my order" },
    ]);
  }
  return nextCheckoutStep(c);
}

async function confirm(c: Ctx) {
  const s = c.state;
  try {
    const { order, totalMinor, currency } = await placeOrder(c.tenant, {
      items: s.basket,
      customer: { name: s.name!, phone: s.phone ?? c.conv.customerPhone },
      eventDate: s.eventDate, guests: s.guests ?? null, fulfilment: s.fulfilment ?? null, postcode: s.postcode ?? null,
      notes: [s.notes, `Ordered in ${c.conv.channel === "WHATSAPP" ? "WhatsApp" : "Instagram DMs"} chat`].filter(Boolean).join("\n"),
      channel: c.conv.channel === "WHATSAPP" ? "WHATSAPP" : "DM",
      conversationId: c.conv.id,
    });
    const settings = storeSettings(c.tenant.storeSettings);
    const deposit = settings.depositPercent ? Math.round((totalMinor * settings.depositPercent) / 100) : 0;
    c.orderId = order.id;
    const name = s.name!.split(" ")[0];
    c.state = { ...freshState(), name: s.name, phone: s.phone };
    say(c, [
      `🎉 Thank you, ${name}! Your order is in.`,
      `Order ref: *${orderRef(order.id)}* – total ${formatMoney(totalMinor, currency)}`,
      "",
      `${c.tenant.name} will check the date and confirm with you here${deposit ? `, then send details for the ${settings.depositPercent}% deposit (${formatMoney(deposit, currency)}) to secure your booking` : ""}.`,
    ].join("\n"), [{ id: "menu", title: "Order something else" }]);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    if (/date|booked|notice/i.test(e.message)) {
      s.eventDate = undefined;
      s.step = "date";
      return say(c, `${e.message}.\nWhat other date would work? (e.g. 24/12)`);
    }
    s.step = "idle";
    say(c, `Sorry – ${e.message.charAt(0).toLowerCase()}${e.message.slice(1)}.`, [{ id: "basket", title: "See my order" }, { id: "menu", title: "See the menu" }]);
  }
}

/** Free text typed at a step that expects an answer (date, guests, name…). Returns false if it wasn't one. */
async function answer(c: Ctx, text: string): Promise<boolean> {
  const s = c.state;
  switch (s.step) {
    case "qty": {
      const n = firstNumber(text);
      if (!n || n < 1 || n > 999) { say(c, "Please type how many you'd like, e.g. *2*.", [{ id: "qty:1", title: "1" }, { id: "qty:2", title: "2" }, { id: "qty:3", title: "3" }]); return true; }
      await addToBasket(c, n);
      return true;
    }
    case "date": {
      const day = parseDay(text, todayIn(c.tenant.timezone));
      if (!day) { say(c, "Sorry, I didn't catch that date. Please type it like *24/12* or *24 December*."); return true; }
      const problem = await dateProblem(c.tenant, day);
      if (problem) { say(c, `${problem}.\nWhat other date would work?`); return true; }
      s.eventDate = day;
      await nextCheckoutStep(c);
      return true;
    }
    case "guests": {
      const n = firstNumber(text);
      if (!n || n < 1 || n > 100000) { say(c, "Please type a number of guests, e.g. *50*.", [{ id: "guests:none", title: "Not sure yet" }]); return true; }
      s.guests = n;
      await nextCheckoutStep(c);
      return true;
    }
    case "postcode": {
      const pc = text.trim().toUpperCase().replace(/\s+/g, " ");
      if (c.tenant.country === "GB" || c.tenant.currency === "GBP" ? !UK_POSTCODE.test(pc) : pc.length < 2 || pc.length > 20) {
        say(c, "That doesn't look like a postcode – please type it like *SE15 4QL*.");
        return true;
      }
      s.postcode = pc;
      await nextCheckoutStep(c);
      return true;
    }
    case "name": {
      const name = text.trim().slice(0, 120);
      if (name.length < 2) { say(c, "Please type your name."); return true; }
      s.name = name;
      await nextCheckoutStep(c);
      return true;
    }
    case "phone": {
      const digits = text.replace(/[^\d+]/g, "");
      if (digits.replace(/\D/g, "").length < 7) { say(c, "Please type a phone number, e.g. *07700 900123*."); return true; }
      s.phone = digits;
      await nextCheckoutStep(c);
      return true;
    }
    case "notes": {
      s.notes = text.trim().slice(0, 1000);
      await nextCheckoutStep(c);
      return true;
    }
    default:
      return false;
  }
}

async function choose(c: Ctx, id: string) {
  const s = c.state;
  const [kind, a, b] = id.split(":");
  switch (kind) {
    case "main": return welcome(c);
    case "menu": return showMenu(c);
    case "cat": return showDishes(c, Number(a), 0);
    case "page": return showDishes(c, a === "all" ? null : Number(a), Number(b));
    case "dish": {
      const p = c.products.find((x) => x.id === a);
      return p ? showDish(c, p) : showMenu(c);
    }
    case "size": {
      const p = c.products.find((x) => x.id === s.productId);
      const o = p ? productOptions(p)[Number(a)] : undefined;
      if (!p || !o) return showMenu(c);
      s.option = o.label;
      return askQty(c, p);
    }
    case "qty": return addToBasket(c, Math.max(1, Math.min(999, Number(a) || 1)));
    case "basket": return showBasket(c);
    case "clear":
      s.basket = [];
      return welcome(c, "Done – your order is empty.");
    case "checkout": return checkout(c);
    case "guests": s.guests = null; return nextCheckoutStep(c);
    case "deliv": s.fulfilment = "DELIVERY"; return nextCheckoutStep(c);
    case "collect": s.fulfilment = "COLLECTION"; s.postcode = undefined; return nextCheckoutStep(c);
    case "usename": s.name = c.conv.customerName ?? undefined; return nextCheckoutStep(c);
    case "nonotes": s.notes = null; return nextCheckoutStep(c);
    case "change":
      Object.assign(s, { eventDate: undefined, guests: undefined, fulfilment: undefined, postcode: undefined, notes: undefined, name: undefined });
      return nextCheckoutStep(c);
    case "confirm": return s.step === "confirm" ? confirm(c) : checkout(c);
    case "cancel":
      c.state = freshState();
      return welcome(c, "No problem – I've cancelled that order.");
    case "human":
      c.handoff = true;
      s.step = "idle";
      return say(c, `No problem 🙏 Someone from ${c.tenant.name} will reply here as soon as they can.\n\n(Type *menu* any time to order with me.)`);
    default:
      return welcome(c);
  }
}

/** Turn what the customer typed into one of the choices we offered, if it obviously is one. */
function matchChoice(c: Ctx, text: string, lastTitles: Map<string, string>): string | null {
  const t = text.trim().toLowerCase();
  const offered = c.state.offered ?? [];
  if (/^\d{1,2}$/.test(t) && c.state.step !== "qty" && c.state.step !== "guests") {
    const id = offered[Number(t) - 1];
    if (id) return id;
  }
  for (const id of offered) if (lastTitles.get(id)?.toLowerCase() === t) return id;
  if (/^(menu|order|start|food|see (the )?menu)$/.test(t)) return "menu";
  if (/^(basket|cart|my order)$/.test(t)) return "basket";
  if (/^(checkout|check out|done|that'?s all)$/.test(t)) return "checkout";
  if (/^(cancel|stop|start again|restart)$/.test(t)) return "cancel";
  if (/^(human|agent|person|staff|talk to (a )?(person|human|someone)|speak to (a )?(person|human|someone))$/.test(t)) return "human";
  if (/^(hi+|hello|hey|hiya|good (morning|afternoon|evening))\b/.test(t) && !FREE_TEXT.includes(c.state.step)) return "main";
  if (c.state.step === "browse" || c.state.step === "idle") {
    const p = c.products.find((x) => x.name.toLowerCase() === t);
    if (p) return `dish:${p.id}`;
  }
  return null;
}

export async function runBot(tenant: Tenant, conv: BotConversation, rawState: unknown, input: Incoming, lastChoices: Choice[] = []): Promise<BotResult> {
  const products = await prisma.product.findMany({ where: { tenantId: tenant.id, active: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  const c: Ctx = { tenant, conv, products, state: readState(rawState), replies: [] };
  const titles = new Map(lastChoices.map((x) => [x.id, x.title]));
  const text = input.text?.trim() ?? "";

  if (input.choiceId) {
    await choose(c, input.choiceId);
  } else if (!text) {
    say(c, "I can only read text for now 🙂 Type *menu* to see what we have, or *person* to talk to someone.", mainChoices(c));
  } else {
    // Hard commands work anywhere, even mid-answer.
    const hard = /^(menu|cancel|basket|human|person)$/i.test(text) ? matchChoice(c, text, titles) : null;
    if (hard) await choose(c, hard);
    else if (FREE_TEXT.includes(c.state.step) && !(c.state.step === "qty" && !/\d/.test(text) && matchChoice(c, text, titles))) {
      if (!(await answer(c, text))) welcome(c);
    } else {
      const id = matchChoice(c, text, titles);
      if (id) await choose(c, id);
      else if (c.state.step === "idle" && c.state.basket.length === 0 && !c.state.offered) welcome(c);
      else {
        const shown = lastChoices.length ? lastChoices : mainChoices(c);
        say(c, "Sorry, I didn't get that. Tap one of the options 👇 (or type *person* to talk to someone)", shown);
      }
    }
  }
  return { replies: c.replies, state: c.state, handoff: c.handoff, orderId: c.orderId };
}
