import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../../config.js";
import { AppError } from "../../lib/errors.js";

export const billingConfigured = () => Boolean(config.STRIPE_BILLING_SECRET_KEY && config.STRIPE_BILLING_WEBHOOK_SECRET);

export interface StripeSubscription {
  id: string;
  customer: string;
  status: "incomplete" | "incomplete_expired" | "trialing" | "active" | "past_due" | "canceled" | "unpaid" | "paused";
  trial_end: number | null;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  current_period_end: number;
  metadata: Record<string, string>;
  items: { data: { id: string; price: { product: string } }[] };
}

/** The API version is pinned so Stripe changes can't alter the fields we read. */
export async function stripe<T>(method: "GET" | "POST" | "DELETE", path: string, form?: Record<string, string>): Promise<T> {
  if (!billingConfigured()) throw new AppError(503, "billing_unavailable", "Online payment isn't set up yet");
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.STRIPE_BILLING_SECRET_KEY}`,
      "Stripe-Version": "2024-06-20",
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  const data = (await res?.json().catch(() => ({}))) as { error?: { message?: string } } | undefined;
  if (!res?.ok) {
    console.warn(`[billing] Stripe ${method} ${path.split("?")[0]} failed: ${res?.status ?? "network"} ${data?.error?.message ?? ""}`);
    throw new AppError(502, "billing_error", "The payment provider had a problem – please try again");
  }
  return data as T;
}

export function webhookSignatureOk(raw: Buffer, header: string, now = Date.now()): boolean {
  const secret = config.STRIPE_BILLING_WEBHOOK_SECRET;
  const parts = header.split(",").map((p) => p.split("=", 2));
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!secret || !t || !(Math.abs(now / 1000 - Number(t)) <= 300)) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.`).update(raw).digest("hex"));
  return parts.some(([k, v]) => k === "v1" && v?.length === expected.length && timingSafeEqual(Buffer.from(v), expected));
}
