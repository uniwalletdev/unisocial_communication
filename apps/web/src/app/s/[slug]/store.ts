"use client";
import { useCallback, useEffect, useState } from "react";

export interface StoreOption { label: string; serves?: string; priceMinor: number; price: string }
export interface StoreProduct {
  id: string; name: string; description: string | null; imageUrls: string[]; price: string; priceMinor: number; currency: string;
  category: string | null; allergens: string[]; options: StoreOption[]; canCheckout: boolean;
}
export interface Ordering {
  askEventDetails: boolean; minNoticeDays: number; earliestDate: string; fullDates: string[]; depositPercent: number;
  minOrderMinor: number; minOrder: string | null; deliveryInfo: string | null; terms: string | null;
}
export interface Store {
  name: string; slug: string; currency: string; description: string | null; logoUrl: string | null; primaryColor: string | null;
  whatsappEnabled: boolean; ordering: Ordering; products: StoreProduct[];
}
export const accent = (s: Store | null) => (s?.primaryColor && /^#[0-9a-f]{3,8}$/i.test(s.primaryColor) ? s.primaryColor : "#16181d");

export function formatMoney(minor: number, currency: string) {
  try { return new Intl.NumberFormat("en", { style: "currency", currency }).format(minor / 100); }
  catch { return `${currency} ${(minor / 100).toFixed(2)}`; }
}

/** Unit price for a basket line; null if the product or size no longer exists. */
export function linePrice(store: Store, line: BasketLine): number | null {
  const p = store.products.find((x) => x.id === line.productId);
  if (!p) return null;
  if (p.options.length === 0) return line.option ? null : p.priceMinor;
  return p.options.find((o) => o.label === line.option)?.priceMinor ?? null;
}

export interface BasketLine { productId: string; option?: string; quantity: number }

/** Basket kept in the browser, one per store. */
export function useBasket(slug: string) {
  const key = `basket:${slug}`;
  const [lines, setLines] = useState<BasketLine[]>([]);
  useEffect(() => {
    try { setLines(JSON.parse(localStorage.getItem(key) ?? "[]")); } catch { setLines([]); }
  }, [key]);
  const save = useCallback((next: BasketLine[]) => {
    setLines(next);
    localStorage.setItem(key, JSON.stringify(next));
  }, [key]);
  const add = (line: BasketLine) => {
    const i = lines.findIndex((l) => l.productId === line.productId && l.option === line.option);
    save(i >= 0 ? lines.map((l, j) => (j === i ? { ...l, quantity: l.quantity + line.quantity } : l)) : [...lines, line]);
  };
  const setQty = (index: number, quantity: number) => save(quantity <= 0 ? lines.filter((_, j) => j !== index) : lines.map((l, j) => (j === index ? { ...l, quantity } : l)));
  const clear = () => save([]);
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  return { lines, add, setQty, clear, count };
}

/** Keep ?ref= (tracked link) and ?src= (e.g. src=ig) on every storefront link. */
export function carry(params: { ref?: string; src?: string }) {
  const q = new URLSearchParams();
  if (params.ref) q.set("ref", params.ref);
  if (params.src) q.set("src", params.src);
  const s = q.toString();
  return s ? `?${s}` : "";
}
