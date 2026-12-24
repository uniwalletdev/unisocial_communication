"use client";
import { useCallback, useEffect, useState } from "react";
import type { SelectHTMLAttributes } from "react";
import { Badge, Button, Card, Field, Input, Textarea } from "@/components/ui";

/** Compact select for card headers and table rows. */
const Select = ({ className: _c, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className="rounded-md border border-line bg-white px-2 py-1 text-xs focus:border-brand-500 focus:outline-none" />
);
import { api, errorText } from "@/lib/api";
import { toMinor } from "@/lib/business";
import { money, PLATFORM_LABEL } from "@/lib/format";
import type { Order, OrderStage, StoreSettings, Tenant } from "@/lib/types";

type Notify = (kind: "error" | "success", text: string) => void;

const STAGES: OrderStage[] = ["NEW", "DEPOSIT_PAID", "CONFIRMED", "DELIVERED", "CANCELLED"];
const STAGE_TONE: Record<OrderStage, string> = { NEW: "PENDING", DEPOSIT_PAID: "SCHEDULED", CONFIRMED: "APPROVED", DELIVERED: "PAID", CANCELLED: "CANCELLED" };
const STAGE_NAME: Record<OrderStage, string> = { NEW: "New", DEPOSIT_PAID: "Deposit paid", CONFIRMED: "Confirmed", DELIVERED: "Done", CANCELLED: "Cancelled" };
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export function OrdersCard({ tenant, orders, manage, onChange, notify, className }: { tenant: Tenant; orders: Order[]; manage: boolean; onChange: () => void; notify: Notify; className?: string }) {
  const [filter, setFilter] = useState<"open" | "all">("open");
  const shown = orders.filter((o) => filter === "all" || (o.stage !== "DELIVERED" && o.stage !== "CANCELLED"));
  const update = async (o: Order, body: Record<string, unknown>, ok: string) => {
    try { await api(`/v1/tenants/${tenant.id}/orders/${o.id}`, { method: "PATCH", body }); notify("success", ok); onChange(); }
    catch (e) { notify("error", errorText(e)); }
  };
  return (
    <Card title="Your orders" className={className} action={
      <Select value={filter} onChange={(e) => setFilter(e.target.value as "open" | "all")} className="w-auto py-1 text-xs" aria-label="Show orders">
        <option value="open">Open orders</option><option value="all">All orders</option>
      </Select>
    }>
      {shown.length === 0 ? <p className="text-sm text-muted">{filter === "open" ? "No open orders." : "No orders yet."}</p> : (
        <ul className="divide-y divide-line">
          {shown.map((o) => {
            const lines = o.items ?? (o.product ? [{ name: o.product.name, option: null, quantity: o.quantity, unitMinor: 0, productId: "" }] : []);
            return (
              <li key={o.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">
                      {o.eventDate ? day(o.eventDate) : new Date(o.createdAt).toLocaleDateString()} · {o.customerName ?? "Customer"}
                      <span className="ml-2 font-mono text-xs text-muted">#{o.ref}</span>
                    </div>
                    <div className="text-xs text-muted">
                      {[o.customerPhone, o.guests && `${o.guests} guests`, o.fulfilment && (o.fulfilment === "DELIVERY" ? `Delivery ${o.postcode ?? ""}` : "Collection"),
                        o.link ? `via ${PLATFORM_LABEL[o.link.platform ?? "DIRECT"] ?? "link"}` : o.channel.toLowerCase()].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-medium tabular-nums">{money(o.amountMinor, o.currency)}</div>
                    {o.depositMinor ? <div className="text-xs text-muted">deposit {money(o.depositMinor, o.currency)}</div> : null}
                  </div>
                </div>
                <ul className="mt-1 text-xs">{lines.map((l, i) => <li key={i}>{l.quantity} × {l.name}{l.option ? ` (${l.option})` : ""}</li>)}</ul>
                {o.notes && <p className="mt-1 whitespace-pre-line text-xs text-muted">“{o.notes}”</p>}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge tone={STAGE_TONE[o.stage]}>{STAGE_NAME[o.stage]}</Badge>
                  {o.status === "PAID" && <Badge>PAID</Badge>}
                  {manage && (
                    <>
                      <Select value={o.stage} aria-label={`Stage for order ${o.ref}`} className="w-auto py-1 text-xs" onChange={(e) => {
                        const stage = e.target.value as OrderStage;
                        const deposit = stage === "DEPOSIT_PAID" && !o.depositMinor ? Math.round(o.amountMinor * (tenant.storeSettings?.depositPercent ?? 0) / 100) || null : undefined;
                        update(o, { stage, ...(deposit ? { depositMinor: deposit } : {}) }, `Order #${o.ref}: ${STAGE_NAME[stage]}`);
                      }}>
                        {STAGES.map((s) => <option key={s} value={s}>{STAGE_NAME[s]}</option>)}
                      </Select>
                      {o.status !== "PAID" && o.stage !== "CANCELLED" && (
                        <Button size="sm" variant="ghost" onClick={() => update(o, { status: "PAID" }, `Order #${o.ref} marked fully paid`)}>Mark as paid</Button>
                      )}
                      {o.customerPhone && (
                        <a className="text-xs text-brand-600 hover:underline" target="_blank" rel="noreferrer"
                          href={`https://wa.me/${o.customerPhone.replace(/[^0-9]/g, "").replace(/^0/, tenant.country === "GB" ? "44" : tenant.country === "NG" ? "234" : "")}`}>
                          Message customer
                        </a>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

interface Prep { from: string; to: string; items: { name: string; option: string | null; quantity: number; confirmedQuantity: number }[]; days: { date: string; orders: number; guests: number }[] }

export function PrepListCard({ tenant, refreshKey }: { tenant: Tenant; refreshKey: number }) {
  const [days, setDays] = useState(7);
  const [prep, setPrep] = useState<Prep | null>(null);
  const load = useCallback(() => api<Prep>(`/v1/tenants/${tenant.id}/prep-list?days=${days}`).then(setPrep).catch(() => setPrep(null)), [tenant.id, days]);
  useEffect(() => { load(); }, [load, refreshKey]);
  return (
    <Card title="What to make" action={
      <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-auto py-1 text-xs" aria-label="Period">
        <option value={7}>Next 7 days</option><option value={14}>Next 14 days</option><option value={30}>Next 30 days</option>
      </Select>
    }>
      {!prep || prep.items.length === 0 ? <p className="text-sm text-muted">Nothing to make in these dates.</p> : (
        <>
          <ul className="space-y-1 text-sm">
            {prep.items.map((i) => (
              <li key={`${i.name}|${i.option}`} className="flex justify-between gap-2">
                <span>{i.name}{i.option ? ` (${i.option})` : ""}</span>
                <span className="tabular-nums font-medium">{i.quantity}{i.confirmedQuantity < i.quantity && <span className="font-normal text-muted"> ({i.confirmedQuantity} confirmed)</span>}</span>
              </li>
            ))}
          </ul>
          <ul className="mt-3 border-t border-line pt-2 text-xs text-muted">
            {prep.days.map((d) => <li key={d.date}>{day(d.date)}: {d.orders} order{d.orders === 1 ? "" : "s"}{d.guests ? `, ${d.guests} guests` : ""}</li>)}
          </ul>
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => {
            const text = prep.items.map((i) => `${i.quantity} × ${i.name}${i.option ? ` (${i.option})` : ""}`).join("\n");
            navigator.clipboard.writeText(text);
          }}>Copy list</Button>
        </>
      )}
    </Card>
  );
}

export function StoreSettingsCard({ tenant, notify, onSaved }: { tenant: Tenant; notify: Notify; onSaved: () => void }) {
  const [s, setS] = useState<StoreSettings | null>(null);
  const [ask, setAsk] = useState(false);
  useEffect(() => { api<StoreSettings>(`/v1/tenants/${tenant.id}/store-settings`).then((x) => { setS(x); setAsk(x.askEventDetails); }).catch(() => {}); }, [tenant.id]);
  if (!s) return null;
  return (
    <Card title="How ordering works">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const n = (k: string) => Number(f.get(k) || 0);
        try {
          await api(`/v1/tenants/${tenant.id}/store-settings`, {
            method: "PUT",
            body: {
              askEventDetails: ask, minNoticeDays: ask ? n("minNoticeDays") : s.minNoticeDays, maxOrdersPerDay: ask ? n("maxOrdersPerDay") : s.maxOrdersPerDay,
              depositPercent: n("depositPercent"), minOrderMinor: toMinor(f.get("minOrder")),
              deliveryInfo: String(f.get("deliveryInfo") || "") || undefined, terms: String(f.get("terms") || "") || undefined,
            },
          });
          notify("success", "Saved");
          onSaved();
        } catch (err) { notify("error", errorText(err)); }
      }}>
        <label className="flex items-start gap-3 rounded-xl border border-line p-3 text-sm">
          <input type="checkbox" className="mt-1" checked={ask} onChange={(e) => setAsk(e.target.checked)} />
          <span><span className="block font-medium">People order for a date</span><span className="text-muted">Turn this on for catering, cakes and events. We&apos;ll ask for the date, guests, and delivery or collection.</span></span>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          {ask && <Field label="How many days' notice do you need?"><Input name="minNoticeDays" type="number" min={0} defaultValue={s.minNoticeDays} /></Field>}
          {ask && <Field label="Most orders you can take in a day" hint="0 means no limit"><Input name="maxOrdersPerDay" type="number" min={0} defaultValue={s.maxOrdersPerDay} /></Field>}
          <Field label="Deposit to confirm an order (%)" hint="0 means no deposit"><Input name="depositPercent" type="number" min={0} max={100} defaultValue={s.depositPercent} /></Field>
          <Field label={`Smallest order you accept (${tenant.currency})`} hint="Leave blank for any size"><Input name="minOrder" inputMode="decimal" defaultValue={s.minOrderMinor ? s.minOrderMinor / 100 : ""} /></Field>
        </div>
        <Field label="Where you deliver, and what it costs"><Textarea name="deliveryInfo" rows={2} defaultValue={s.deliveryInfo ?? ""} placeholder="Free within 3 miles, £5 up to 10 miles" /></Field>
        <Field label="Anything customers should know before ordering"><Textarea name="terms" rows={3} defaultValue={s.terms ?? ""} placeholder="Deposits, cancelling, allergies" /></Field>
        <Button>Save</Button>
      </form>
    </Card>
  );
}

interface PaymentAccount { id: string; provider: string; active: boolean }

/** Still needs a key from the payment company, so it's tucked away until there's a one-tap way. */
export function PaymentsCard({ tenant, notify }: { tenant: Tenant; notify: Notify }) {
  const [accounts, setAccounts] = useState<PaymentAccount[]>([]);
  const load = useCallback(() => api<PaymentAccount[]>(`/v1/tenants/${tenant.id}/payment-accounts`).then(setAccounts).catch(() => {}), [tenant.id]);
  useEffect(() => { load(); }, [load]);
  const active = accounts.find((a) => a.active);
  return (
    <Card title="Getting paid">
      <p className="text-sm text-muted">{active ? `Customers can pay online with ${active.provider.charAt(0)}${active.provider.slice(1).toLowerCase()}. The money goes straight to you.` : "Customers send their order on WhatsApp and pay you the way you agree with them, such as a bank transfer."}</p>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted hover:text-ink">I already have a Stripe, Paystack or Flutterwave account</summary>
        <form className="mt-3 max-w-md space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          try {
            await api(`/v1/tenants/${tenant.id}/payment-accounts/${f.get("provider")}`, { method: "PUT", body: { secretKey: f.get("secretKey") } });
            form.reset(); await load(); notify("success", "Online payment is on");
          } catch (err) { notify("error", errorText(err)); }
        }}>
          <Field label="Company"><select name="provider" className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm"><option value="STRIPE">Stripe</option><option value="PAYSTACK">Paystack</option><option value="FLUTTERWAVE">Flutterwave</option></select></Field>
          <Field label="Secret key" hint="From that company's website. We lock it away and never show it again."><Input name="secretKey" type="password" required autoComplete="off" /></Field>
          <Button size="sm">Turn on online payment</Button>
        </form>
      </details>
    </Card>
  );
}
