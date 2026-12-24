import type { Tenant } from "./types";

export const BUSINESS_TYPES = ["Food & drink", "Fashion", "Beauty & hair", "Shop or crafts", "Services", "Events", "Church or charity", "Something else"];

/** Food businesses have a menu; everyone else has products. */
export function words(t: { name: string; industry: string | null }) {
  const food = t.industry ? t.industry === "Food & drink" : /food|kitchen|cater|cake|bak(e|er)|grill|restaurant|cafe|jollof|chops/i.test(t.name);
  return food ? { food, page: "Menu", item: "dish", items: "dishes" } : { food, page: "Products", item: "product", items: "products" };
}

export const shopUrl = (t: Pick<Tenant, "slug">) => (typeof window === "undefined" ? "" : `${window.location.origin}/s/${t.slug}`);
/** "45,000" / "£65.50" → minor units */
export const toMinor = (v: unknown) => Math.round(Number(String(v ?? "0").replace(/[^0-9.]/g, "")) * 100);

/** Is this business waiting for a plan before its accounts can be connected? */
export const needsPlan = (t: Tenant) => t.billingStatus === "NONE" || t.billingStatus === "CANCELED";
