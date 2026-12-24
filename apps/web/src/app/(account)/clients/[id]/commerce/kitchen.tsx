"use client";
import { useCallback, useEffect, useState } from "react";
import type { SelectHTMLAttributes } from "react";
import { Badge, Button, Card, Field, Input, Textarea } from "@/components/ui";

/** Compact select for card headers and table rows. */
const Select = ({ className: _c, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className="rounded-md border border-line bg-white px-2 py-1 text-xs focus:border-brand-500 focus:outline-none" />
);
import { api, errorText } from "@/lib/api";
import { money, pretty, PLATFORM_LABEL } from "@/lib/format";
import type { Order, OrderStage, ProductOption, StoreSettings, Tenant } from "@/lib/types";

type Notify = (kind: "error" | "success", text: string) => void;

/** Parse "45,000" / "45000.50" / "£65" into minor units. */
export const toMinor = (v: unknown) => Math.round(Number(String(v ?? "0").replace(/[^0-9.]/g, "")) * 100);

export interface ImportRow { name: string; category?: string; description?: string; priceMinor?: number; options?: ProductOption[]; allergens?: string[] }

/**
 * Menu pasted from a sheet or typed, one line per dish size:
 *   Category | Dish | Size | Serves | Price | Allergens | Description
 * Tabs work too (paste straight from Google Sheets / Excel). Lines for the same dish become its sizes.
 */
export function parseMenu(text: string): { rows: ImportRow[]; errors: string[] } {
  const rows: ImportRow[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, n) => {
    if (!line.trim() || /^\s*category\s*[|\t]/i.test(line)) return;
    const c = line.split(/\t|\|/).map((s) => s.trim());
    const [category, name, size, serves, price, allergens, description] = c;
    if (!name || !price || Number.isNaN(toMinor(price)) || toMinor(price) <= 0) { errors.push(`Line ${n + 1}: needs at least a dish name and a price`); return; }
    let row = rows.find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (!row) {
      row = { name, category: category || undefined, description: description || undefined, allergens: allergens ? allergens.split(/[,;]/).map((s) => s.trim()).filter(Boolean) : [] };
      rows.push(row);
    }
    if (size) (row.options ??= []).push({ label: size, serves: serves || undefined, priceMinor: toMinor(price) });
    else row.priceMinor = toMinor(price);
  });
  return { rows, errors };
}

export function MenuImportCard({ tenant, onDone, notify }: { tenant: Tenant; onDone: () => void; notify: Notify }) {
  const [text, setText] = useState("");
  const { rows, errors } = parseMenu(text);
  const sizes = rows.reduce((n, r) => n + (r.options?.length ?? 1), 0);
  return (
    <Card title="Import menu / catalogue">
      <p className="mb-2 text-sm text-muted">
        One line per dish or size: <code className="text-xs">Category | Dish | Size | Serves | Price | Allergens | Description</code>.
        Paste straight from a spreadsheet. Lines with the same dish become its sizes. Dishes already on the menu are updated, not duplicated.
      </p>
      <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Rice | Jollof Rice | 4L | 5–7 | 25 | | Smoky party jollof\nRice | Jollof Rice | 12L | 15–20 | 65\nParty Packs | Small Chops Box | | | 15 | Gluten, Egg | Puff-puff, samosa, spring rolls"} className="font-mono text-xs" />
      {text && <p className="mt-2 text-xs text-muted">{rows.length} dishes, {sizes} prices ready{errors.length ? `, ${errors.length} line(s) skipped: ${errors.slice(0, 3).join("; ")}` : ""}.</p>}
      <Button size="sm" className="mt-3" disabled={rows.length === 0} onClick={async () => {
        try {
          const r = await api<{ created: number; updated: number }>(`/v1/tenants/${tenant.id}/products/import`, { body: { products: rows } });
          notify("success", `Menu imported: ${r.created} new, ${r.updated} updated`);
          setText("");
          onDone();
        } catch (e) { notify("error", errorText(e)); }
      }}>Import {rows.length || ""} dishes</Button>
    </Card>
  );
}

const STAGES: OrderStage[] = ["NEW", "DEPOSIT_PAID", "CONFIRMED", "DELIVERED", "CANCELLED"];
const STAGE_TONE: Record<OrderStage, string> = { NEW: "PENDING", DEPOSIT_PAID: "SCHEDULED", CONFIRMED: "APPROVED", DELIVERED: "PAID", CANCELLED: "CANCELLED" };
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export function OrdersCard({ tenant, orders, manage, onChange, notify, className }: { tenant: Tenant; orders: Order[]; manage: boolean; onChange: () => void; notify: Notify; className?: string }) {
  const [filter, setFilter] = useState<"open" | "all">("open");
  const shown = orders.filter((o) => filter === "all" || (o.stage !== "DELIVERED" && o.stage !== "CANCELLED"));
  const update = async (o: Order, body: Record<string, unknown>, ok: string) => {
    try { await api(`/v1/tenants/${tenant.id}/orders/${o.id}`, { method: "PATCH", body }); notify("success", ok); onChange(); }
    catch (e) { notify("error", errorText(e)); }
  };
  return (
    <Card title="Orders" className={className} action={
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
                  <Badge tone={STAGE_TONE[o.stage]}>{o.stage}</Badge>
                  {o.status === "PAID" && <Badge>PAID</Badge>}
                  {manage && (
                    <>
                      <Select value={o.stage} aria-label={`Stage for order ${o.ref}`} className="w-auto py-1 text-xs" onChange={(e) => {
                        const stage = e.target.value as OrderStage;
                        const deposit = stage === "DEPOSIT_PAID" && !o.depositMinor ? Math.round(o.amountMinor * (tenant.storeSettings?.depositPercent ?? 0) / 100) || null : undefined;
                        update(o, { stage, ...(deposit ? { depositMinor: deposit } : {}) }, `Order #${o.ref}: ${pretty(stage)}`);
                      }}>
                        {STAGES.map((s) => <option key={s} value={s}>{pretty(s)}</option>)}
                      </Select>
                      {o.status !== "PAID" && o.stage !== "CANCELLED" && (
                        <Button size="sm" variant="ghost" onClick={() => update(o, { status: "PAID" }, `Order #${o.ref} marked fully paid`)}>Mark fully paid</Button>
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
    <Card title="Prep & shopping list" action={
      <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-auto py-1 text-xs" aria-label="Period">
        <option value={7}>Next 7 days</option><option value={14}>Next 14 days</option><option value={30}>Next 30 days</option>
      </Select>
    }>
      {!prep || prep.items.length === 0 ? <p className="text-sm text-muted">Nothing to cook in this period.</p> : (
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
  useEffect(() => { api<StoreSettings>(`/v1/tenants/${tenant.id}/store-settings`).then(setS).catch(() => {}); }, [tenant.id]);
  if (!s) return null;
  return (
    <Card title="Ordering rules">
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const n = (k: string) => Number(f.get(k) || 0);
        try {
          await api(`/v1/tenants/${tenant.id}/store-settings`, {
            method: "PUT",
            body: {
              askEventDetails: f.get("askEventDetails") === "on", minNoticeDays: n("minNoticeDays"), maxOrdersPerDay: n("maxOrdersPerDay"),
              depositPercent: n("depositPercent"), minOrderMinor: toMinor(f.get("minOrder")),
              deliveryInfo: String(f.get("deliveryInfo") || "") || undefined, terms: String(f.get("terms") || "") || undefined,
            },
          });
          notify("success", "Ordering rules saved");
          onSaved();
        } catch (err) { notify("error", errorText(err)); }
      }}>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="askEventDetails" defaultChecked={s.askEventDetails} /> Ask for date, guests, delivery or collection</label>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Minimum notice (days)"><Input name="minNoticeDays" type="number" min={0} defaultValue={s.minNoticeDays} /></Field>
          <Field label="Max orders per day" hint="0 = no limit"><Input name="maxOrdersPerDay" type="number" min={0} defaultValue={s.maxOrdersPerDay} /></Field>
          <Field label="Deposit %"><Input name="depositPercent" type="number" min={0} max={100} defaultValue={s.depositPercent} /></Field>
          <Field label={`Minimum order (${tenant.currency})`}><Input name="minOrder" inputMode="decimal" defaultValue={s.minOrderMinor ? s.minOrderMinor / 100 : ""} /></Field>
        </div>
        <Field label="Delivery areas & fees"><Textarea name="deliveryInfo" rows={2} defaultValue={s.deliveryInfo ?? ""} /></Field>
        <Field label="Terms (deposit, cancellation, allergens)"><Textarea name="terms" rows={3} defaultValue={s.terms ?? ""} /></Field>
        <Button size="sm">Save rules</Button>
      </form>
    </Card>
  );
}
