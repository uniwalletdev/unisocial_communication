"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Alert, Field, Input, Spinner, Textarea } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { accent, carry, formatMoney, linePrice, type Store, useBasket } from "../store";

interface Placed { orderId: string; ref: string; total: string; url: string }

function BasketInner() {
  const { slug } = useParams<{ slug: string }>();
  const search = useSearchParams();
  const ref = search.get("ref") ?? undefined;
  const src = search.get("src") ?? undefined;
  const [store, setStore] = useState<Store | null>(null);
  const [fulfilment, setFulfilment] = useState<"DELIVERY" | "COLLECTION">("DELIVERY");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [placed, setPlaced] = useState<Placed | null>(null);
  const basket = useBasket(slug);

  useEffect(() => {
    api<Store>(`/v1/public/stores/${slug}`, { public: true }).then(setStore).catch((e) => setError(errorText(e)));
  }, [slug]);

  if (!store) return error ? <p className="py-20 text-center text-muted">{error}</p> : <Spinner />;
  const color = accent(store);
  const q = carry({ ref, src });
  const o = store.ordering;
  const lines = basket.lines.map((l, i) => ({ ...l, i, product: store.products.find((p) => p.id === l.productId), unit: linePrice(store, l) }));
  const total = lines.reduce((sum, l) => sum + (l.unit ?? 0) * l.quantity, 0);
  const stale = lines.some((l) => l.unit === null);

  if (placed) {
    return (
      <div className="py-10 text-center">
        <h1 className="text-xl font-semibold">Order {placed.ref} saved</h1>
        <p className="mt-2 text-sm text-muted">Total {placed.total}. Press send in WhatsApp so {store.name} can confirm it.</p>
        <a href={placed.url} className="mt-6 inline-block rounded-xl bg-[#25D366] px-6 py-3.5 font-medium text-white">Open WhatsApp again</a>
        <p className="mt-6"><Link href={`/s/${slug}${q}`} className="text-sm text-muted underline">Back to the menu</Link></p>
      </div>
    );
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const val = (k: string) => String(f.get(k) ?? "").trim() || undefined;
    setBusy(true);
    setError("");
    try {
      const res = await api<Placed>(`/v1/public/stores/${slug}/orders`, {
        public: true,
        body: {
          items: basket.lines,
          customer: { name: val("name"), phone: val("phone") },
          eventDate: val("eventDate"),
          guests: val("guests") ? Number(val("guests")) : undefined,
          fulfilment: o.askEventDetails ? fulfilment : undefined,
          postcode: fulfilment === "DELIVERY" ? val("postcode") : undefined,
          notes: val("notes"),
          ref, source: src,
        },
      });
      basket.clear();
      setPlaced(res);
      window.location.href = res.url;
    } catch (err) { setError(errorText(err)); }
    setBusy(false);
  }

  return (
    <>
      <Link href={`/s/${slug}${q}`} className="text-sm text-muted">← Add more from the menu</Link>
      <h1 className="mt-4 text-2xl font-semibold">Your order</h1>

      {lines.length === 0 ? <p className="mt-6 text-muted">Your order is empty.</p> : (
        <>
          <ul className="mt-4 divide-y divide-line">
            {lines.map((l) => (
              <li key={`${l.productId}-${l.option ?? ""}`} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <div className="font-medium">{l.product?.name ?? "No longer available"}{l.option ? ` · ${l.option}` : ""}</div>
                  <div className="text-xs text-muted">{l.unit === null ? "Please remove this item" : `${formatMoney(l.unit, store.currency)} each`}</div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex items-center rounded-lg border border-line">
                    <button type="button" className="px-3 py-1" onClick={() => basket.setQty(l.i, l.quantity - 1)} aria-label={`One less ${l.product?.name ?? "item"}`}>−</button>
                    <span className="w-7 text-center tabular-nums">{l.quantity}</span>
                    <button type="button" className="px-3 py-1" onClick={() => basket.setQty(l.i, l.quantity + 1)} aria-label={`One more ${l.product?.name ?? "item"}`}>+</button>
                  </div>
                  <span className="w-20 text-right tabular-nums">{formatMoney((l.unit ?? 0) * l.quantity, store.currency)}</span>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex justify-between border-t border-line pt-3 font-semibold"><span>Total</span><span className="tabular-nums">{formatMoney(total, store.currency)}</span></div>
          {o.minOrderMinor > 0 && total < o.minOrderMinor && <p className="mt-2 text-sm text-muted">Minimum order is {o.minOrder}.</p>}
          {o.depositPercent > 0 && <p className="mt-1 text-xs text-muted">A {o.depositPercent}% deposit ({formatMoney(Math.round(total * o.depositPercent / 100), store.currency)}) secures your date once we confirm.</p>}

          <form onSubmit={submit} className="mt-6 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Your name"><Input name="name" required autoComplete="name" /></Field>
              <Field label="Phone"><Input name="phone" type="tel" required autoComplete="tel" /></Field>
            </div>
            {o.askEventDetails && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Date needed" hint={o.minNoticeDays ? `At least ${o.minNoticeDays} days' notice` : undefined}>
                    <Input name="eventDate" type="date" required min={o.earliestDate} onChange={(e) => {
                      e.currentTarget.setCustomValidity(o.fullDates.includes(e.currentTarget.value) ? "Sorry, that date is fully booked" : "");
                    }} />
                  </Field>
                  <Field label="Number of guests"><Input name="guests" type="number" min={1} inputMode="numeric" /></Field>
                </div>
                <fieldset>
                  <legend className="mb-1.5 text-sm font-medium">Delivery or collection</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(["DELIVERY", "COLLECTION"] as const).map((v) => (
                      <label key={v} className={`cursor-pointer rounded-xl border px-4 py-2.5 text-center text-sm ${fulfilment === v ? "border-2 font-medium" : "border-line"}`} style={fulfilment === v ? { borderColor: color } : undefined}>
                        <input type="radio" name="fulfilment" value={v} checked={fulfilment === v} onChange={() => setFulfilment(v)} className="sr-only" />
                        {v === "DELIVERY" ? "Delivery" : "Collection"}
                      </label>
                    ))}
                  </div>
                </fieldset>
                {fulfilment === "DELIVERY" && <Field label="Delivery postcode"><Input name="postcode" required autoComplete="postal-code" /></Field>}
                {o.fullDates.length > 0 && <p className="text-xs text-muted">Fully booked: {o.fullDates.map((d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })).join(", ")}</p>}
              </>
            )}
            <Field label="Notes (allergies, spice level, timings)"><Textarea name="notes" rows={2} /></Field>
            {error && <Alert>{error}</Alert>}
            <button disabled={busy || stale || !store.whatsappEnabled} className="w-full rounded-xl bg-[#25D366] py-3.5 font-medium text-white disabled:opacity-60">
              {busy ? "Saving your order…" : "Send order on WhatsApp"}
            </button>
            <p className="text-center text-xs text-muted">We save your order, then open WhatsApp with it written out. Nothing is charged now.</p>
          </form>
        </>
      )}
    </>
  );
}

export default function BasketPage() {
  return <Suspense fallback={<Spinner />}><BasketInner /></Suspense>;
}
