"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { BasketBar } from "./BasketBar";
import { accent, carry, type Store, useBasket } from "./store";

function StoreInner() {
  const { slug } = useParams<{ slug: string }>();
  const search = useSearchParams();
  const ref = search.get("ref") ?? undefined;
  const src = search.get("src") ?? undefined;
  const [store, setStore] = useState<Store | null>(null);
  const [error, setError] = useState("");
  const basket = useBasket(slug);

  useEffect(() => {
    api<Store>(`/v1/public/stores/${slug}`, { public: true }).then(setStore).catch((e) => setError(errorText(e)));
    api(`/v1/public/stores/${slug}/events`, { public: true, body: { type: "STORE_VIEW", ref } }).catch(() => {});
  }, [slug, ref]);

  if (error) return <p className="py-20 text-center text-muted">{error}</p>;
  if (!store) return <Spinner />;
  const q = carry({ ref, src });
  const color = accent(store);

  // Keep the menu's own order, grouped by category.
  const sections: { name: string; items: Store["products"] }[] = [];
  for (const p of store.products) {
    const name = p.category ?? (store.products.some((x) => x.category) ? "More" : "Menu");
    const s = sections.find((x) => x.name === name) ?? (sections.push({ name, items: [] }), sections[sections.length - 1]!);
    s.items.push(p);
  }
  const o = store.ordering;

  return (
    <div className="pb-24">
      <header className="mb-4 flex items-center gap-3">
        {store.logoUrl && <img src={store.logoUrl} alt="" className="h-14 w-14 rounded-full object-cover" />}
        <div>
          <h1 className="text-xl font-semibold">{store.name}</h1>
          {store.description && <p className="text-sm text-muted">{store.description}</p>}
        </div>
      </header>

      {(o.askEventDetails || o.deliveryInfo || o.minOrder) && (
        <div className="mb-5 rounded-xl bg-canvas px-4 py-3 text-sm">
          <p className="font-medium">How ordering works</p>
          <p className="mt-1 text-ink/80">
            Add dishes to your order, tell us your date{o.askEventDetails ? ", guests and postcode" : ""}, then send it to us on WhatsApp in one tap. We&apos;ll confirm and send payment details.
          </p>
          <ul className="mt-2 space-y-0.5 text-xs text-muted">
            {o.minNoticeDays > 0 && <li>Please order at least {o.minNoticeDays} days ahead.</li>}
            {o.minOrder && <li>Minimum order {o.minOrder}.</li>}
            {o.depositPercent > 0 && <li>A {o.depositPercent}% deposit secures your date.</li>}
            {o.deliveryInfo && <li className="whitespace-pre-line">{o.deliveryInfo}</li>}
          </ul>
        </div>
      )}

      {sections.length > 1 && (
        <nav className="sticky top-0 z-10 -mx-4 mb-4 flex gap-2 overflow-x-auto bg-white/95 px-4 py-2 backdrop-blur">
          {sections.map((s) => (
            <a key={s.name} href={`#${encodeURIComponent(s.name)}`} className="shrink-0 rounded-full border border-line px-3 py-1 text-sm">{s.name}</a>
          ))}
        </nav>
      )}

      {store.products.length === 0 ? <p className="text-muted">The menu is coming soon.</p> : sections.map((s) => (
        <section key={s.name} id={encodeURIComponent(s.name)} className="mb-8 scroll-mt-14">
          {sections.length > 1 && <h2 className="mb-3 text-lg font-semibold">{s.name}</h2>}
          <ul className="divide-y divide-line">
            {s.items.map((p) => (
              <li key={p.id}>
                <Link href={`/s/${slug}/p/${p.id}${q}`} className="flex gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{p.name}</div>
                    {p.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{p.description}</p>}
                    <div className="mt-1 text-sm font-medium" style={{ color }}>{p.price}</div>
                    {p.options.length > 1 && <div className="text-xs text-muted">{p.options.map((x) => x.label).join(" · ")}</div>}
                  </div>
                  {p.imageUrls[0] && <img src={p.imageUrls[0]} alt="" className="h-20 w-20 shrink-0 rounded-lg object-cover" />}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {o.terms && (
        <details className="mt-6 text-sm text-muted">
          <summary className="cursor-pointer">Terms, allergens &amp; cancellations</summary>
          <p className="mt-2 whitespace-pre-line">{o.terms}</p>
        </details>
      )}
      <footer className="mt-12 text-center text-xs text-muted">Powered by UniSocial</footer>
      <BasketBar store={store} basket={basket} href={`/s/${slug}/basket${q}`} />
    </div>
  );
}

export default function StorePage() {
  return <Suspense fallback={<Spinner />}><StoreInner /></Suspense>;
}
