"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Alert, Field, Input, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { BasketBar } from "../../BasketBar";
import { accent, carry, type Store, useBasket } from "../../store";

function ProductInner() {
  const { slug, productId } = useParams<{ slug: string; productId: string }>();
  const search = useSearchParams();
  const ref = search.get("ref") ?? undefined;
  const src = search.get("src") ?? undefined;
  const [store, setStore] = useState<Store | null>(null);
  const [qty, setQty] = useState(1);
  const [option, setOption] = useState<string | undefined>();
  const [added, setAdded] = useState(false);
  const basket = useBasket(slug);
  const [checkout, setCheckout] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Store>(`/v1/public/stores/${slug}`, { public: true }).then(setStore).catch((e) => setError(errorText(e)));
    api(`/v1/public/stores/${slug}/events`, { public: true, body: { type: "PRODUCT_VIEW", productId, ref } }).catch(() => {});
  }, [slug, productId, ref]);

  if (!store) return error ? <p className="py-20 text-center text-muted">{error}</p> : <Spinner />;
  const product = store.products.find((p) => p.id === productId);
  if (!product) return <p className="py-20 text-center text-muted">This product isn&apos;t available.</p>;
  const color = accent(store);
  const q = carry({ ref, src });
  const chosen = product.options.length === 1 ? product.options[0]!.label : option;
  const needsSize = product.options.length > 0 && !chosen;
  const unit = product.options.find((o) => o.label === chosen)?.price ?? (product.options.length ? null : product.price);

  function addToOrder() {
    if (needsSize) { setError("Choose a size first"); return; }
    basket.add({ productId, option: chosen, quantity: qty });
    setAdded(true);
    setError("");
    setQty(1);
  }

  async function whatsapp() {
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>(`/v1/public/stores/${slug}/whatsapp`, { public: true, body: { productId, option: chosen, quantity: qty, ref } });
      window.location.href = url;
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  async function pay(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const { checkoutUrl } = await api<{ checkoutUrl: string }>(`/v1/public/stores/${slug}/checkout`, {
        public: true,
        body: { productId, option: chosen, quantity: qty, ref, customer: { name: f.get("name"), email: f.get("email"), phone: f.get("phone") || undefined } },
      });
      window.location.href = checkoutUrl;
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  return (
    <>
      <Link href={`/s/${slug}${q}`} className="text-sm text-muted">← {store.name} menu</Link>
      {product.imageUrls[0] && (
        <div className="mt-4 aspect-square overflow-hidden rounded-2xl bg-canvas">
          <img src={product.imageUrls[0]} alt={product.name} className="h-full w-full object-cover" />
        </div>
      )}
      {product.imageUrls.length > 1 && (
        <div className="mt-2 flex gap-2 overflow-x-auto">{product.imageUrls.slice(1).map((u) => <img key={u} src={u} alt="" className="h-16 w-16 rounded-lg object-cover" />)}</div>
      )}
      <h1 className="mt-5 text-2xl font-semibold">{product.name}</h1>
      <div className="mt-1 text-lg font-medium" style={{ color }}>{unit ?? product.price}</div>
      {product.description && <p className="mt-3 whitespace-pre-line text-sm text-ink/80">{product.description}</p>}
      {product.allergens.length > 0 && <p className="mt-2 text-xs text-muted">Contains: {product.allergens.join(", ")}. Message us about allergies.</p>}

      {product.options.length > 1 && (
        <fieldset className="mt-5">
          <legend className="mb-2 text-sm text-muted">Size</legend>
          <div className="grid gap-2">
            {product.options.map((o) => (
              <label key={o.label} className={`flex cursor-pointer items-center justify-between rounded-xl border px-4 py-3 text-sm ${chosen === o.label ? "border-2" : "border-line"}`} style={chosen === o.label ? { borderColor: color } : undefined}>
                <span className="flex items-center gap-3">
                  <input type="radio" name="size" value={o.label} checked={chosen === o.label} onChange={() => { setOption(o.label); setError(""); }} className="accent-current" />
                  <span><span className="font-medium">{o.label}</span>{o.serves && <span className="text-muted"> · serves {o.serves}</span>}</span>
                </span>
                <span className="font-medium tabular-nums">{o.price}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {product.options.length === 1 && product.options[0]!.serves && <p className="mt-2 text-sm text-muted">{product.options[0]!.label} · serves {product.options[0]!.serves}</p>}

      <div className="mt-6 flex items-center gap-3">
        <span className="text-sm text-muted">Quantity</span>
        <div className="flex items-center rounded-lg border border-line">
          <button className="px-3 py-1.5" onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Decrease">−</button>
          <span className="w-8 text-center tabular-nums">{qty}</span>
          <button className="px-3 py-1.5" onClick={() => setQty(qty + 1)} aria-label="Increase">+</button>
        </div>
      </div>

      {error && <div className="mt-4"><Alert>{error}</Alert></div>}

      <div className="mt-6 grid gap-3">
        {store.whatsappEnabled && (
          <button disabled={busy} onClick={addToOrder} className="rounded-xl py-3.5 font-medium text-white disabled:opacity-60" style={{ background: color }}>
            Add to order
          </button>
        )}
        {added && <p className="text-center text-sm text-muted">Added. <Link href={`/s/${slug}${q}`} className="underline">Keep browsing</Link> or <Link href={`/s/${slug}/basket${q}`} className="underline">review your order</Link>.</p>}
        {product.canCheckout && !checkout && !store.ordering.askEventDetails && (
          <button className="rounded-xl border border-line py-3.5 font-medium" onClick={() => { if (needsSize) setError("Choose a size first"); else setCheckout(true); }}>Buy now and pay online</button>
        )}
        {checkout && (
          <form onSubmit={pay} className="space-y-3 rounded-xl border border-line p-4">
            <Field label="Full name"><Input name="name" required autoComplete="name" /></Field>
            <Field label="Email (for your receipt)"><Input name="email" type="email" required autoComplete="email" /></Field>
            <Field label="Phone (optional)"><Input name="phone" type="tel" autoComplete="tel" /></Field>
            <button disabled={busy} className="w-full rounded-xl py-3.5 font-medium text-white disabled:opacity-60" style={{ background: color }}>{busy ? "Opening secure checkout…" : "Continue to payment"}</button>
          </form>
        )}
        {store.whatsappEnabled && (
          <button disabled={busy} onClick={whatsapp} className="rounded-xl border-2 border-[#25D366] py-3 text-sm font-medium text-[#128C7E] disabled:opacity-60">
            Ask a question on WhatsApp
          </button>
        )}
      </div>
      <div className="h-24" />
      <BasketBar store={store} basket={basket} href={`/s/${slug}/basket${q}`} />
    </>
  );
}

export default function ProductPage() {
  return <Suspense fallback={<Spinner />}><ProductInner /></Suspense>;
}
