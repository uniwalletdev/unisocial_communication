"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { accent, type Store } from "./store";

function StoreInner() {
  const { slug } = useParams<{ slug: string }>();
  const ref = useSearchParams().get("ref") ?? undefined;
  const [store, setStore] = useState<Store | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Store>(`/v1/public/stores/${slug}`, { public: true }).then(setStore).catch((e) => setError(errorText(e)));
    api(`/v1/public/stores/${slug}/events`, { public: true, body: { type: "STORE_VIEW", ref } }).catch(() => {});
  }, [slug, ref]);

  if (error) return <p className="py-20 text-center text-muted">{error}</p>;
  if (!store) return <Spinner />;
  const q = ref ? `?ref=${ref}` : "";

  return (
    <>
      <header className="mb-6 flex items-center gap-3">
        {store.logoUrl && <img src={store.logoUrl} alt="" className="h-12 w-12 rounded-full object-cover" />}
        <div>
          <h1 className="text-xl font-semibold">{store.name}</h1>
          {store.description && <p className="text-sm text-muted">{store.description}</p>}
        </div>
      </header>
      {store.products.length === 0 ? <p className="text-muted">No products yet.</p> : (
        <div className="grid grid-cols-2 gap-4">
          {store.products.map((p) => (
            <Link key={p.id} href={`/s/${slug}/p/${p.id}${q}`} className="group">
              <div className="aspect-square overflow-hidden rounded-xl bg-canvas">
                {p.imageUrls[0] && <img src={p.imageUrls[0]} alt={p.name} className="h-full w-full object-cover transition group-hover:scale-105" />}
              </div>
              <div className="mt-2 text-sm font-medium">{p.name}</div>
              <div className="text-sm" style={{ color: accent(store) }}>{p.price}</div>
            </Link>
          ))}
        </div>
      )}
      <footer className="mt-12 text-center text-xs text-muted">Powered by UniSocial</footer>
    </>
  );
}

export default function StorePage() {
  return <Suspense fallback={<Spinner />}><StoreInner /></Suspense>;
}
