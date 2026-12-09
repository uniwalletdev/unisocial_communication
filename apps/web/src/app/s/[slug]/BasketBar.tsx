"use client";
import Link from "next/link";
import { accent, formatMoney, linePrice, type Store, type useBasket } from "./store";

/** Sticky "View order" bar shown once something is in the basket. */
export function BasketBar({ store, basket, href }: { store: Store; basket: ReturnType<typeof useBasket>; href: string }) {
  if (basket.count === 0) return null;
  const total = basket.lines.reduce((sum, l) => sum + (linePrice(store, l) ?? 0) * l.quantity, 0);
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white/95 p-3 backdrop-blur">
      <Link href={href} className="mx-auto flex max-w-2xl items-center justify-between rounded-xl px-4 py-3.5 font-medium text-white" style={{ background: accent(store) }}>
        <span>View order · {basket.count} item{basket.count === 1 ? "" : "s"}</span>
        <span className="tabular-nums">{formatMoney(total, store.currency)}</span>
      </Link>
    </div>
  );
}
