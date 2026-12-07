"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Alert, Field, Input, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { accent, type Store } from "../../store";

function ProductInner() {
  const { slug, productId } = useParams<{ slug: string; productId: string }>();
  const ref = useSearchParams().get("ref") ?? undefined;
  const [store, setStore] = useState<Store | null>(null);
  const [qty, setQty] = useState(1);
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

  async function whatsapp() {
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>(`/v1/public/stores/${slug}/whatsapp`, { public: true, body: { productId, quantity: qty, ref } });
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
        body: { productId, quantity: qty, ref, customer: { name: f.get("name"), email: f.get("email"), phone: f.get("phone") || undefined } },
      });
      window.location.href = checkoutUrl;
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  return (
    <>
      <Link href={`/s/${slug}${ref ? `?ref=${ref}` : ""}`} className="text-sm text-muted">← {store.name}</Link>
      <div className="mt-4 aspect-square overflow-hidden rounded-2xl bg-canvas">
        {product.imageUrls[0] && <img src={product.imageUrls[0]} alt={product.name} className="h-full w-full object-cover" />}
      </div>
      {product.imageUrls.length > 1 && (
        <div className="mt-2 flex gap-2 overflow-x-auto">{product.imageUrls.slice(1).map((u) => <img key={u} src={u} alt="" className="h-16 w-16 rounded-lg object-cover" />)}</div>
      )}
      <h1 className="mt-5 text-2xl font-semibold">{product.name}</h1>
      <div className="mt-1 text-lg font-medium" style={{ color }}>{product.price}</div>
      {product.description && <p className="mt-3 whitespace-pre-line text-sm text-ink/80">{product.description}</p>}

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
        {product.canCheckout && !checkout && (
          <button className="rounded-xl py-3.5 font-medium text-white" style={{ background: color }} onClick={() => setCheckout(true)}>Buy now</button>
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
          <button disabled={busy} onClick={whatsapp} className="rounded-xl border-2 border-[#25D366] py-3.5 font-medium text-[#128C7E] disabled:opacity-60">
            Chat to order on WhatsApp
          </button>
        )}
      </div>
    </>
  );
}

export default function ProductPage() {
  return <Suspense fallback={<Spinner />}><ProductInner /></Suspense>;
}
