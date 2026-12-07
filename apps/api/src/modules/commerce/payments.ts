import type { Order, PaymentProvider, Product } from "../../generated/prisma/client.js";
import { AppError } from "../../lib/errors.js";

/**
 * Checkout runs on the merchant's OWN payment account (their secret key),
 * so money settles directly to the client – the platform never holds funds.
 */
export interface CheckoutSession {
  checkoutUrl: string;
  providerRef: string;
}

export interface Verification {
  paid: boolean;
  amountMinor?: number;
  currency?: string;
}

async function call<T = any>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body?.status === false || body?.status === "error") {
    const msg = body?.message ?? body?.error?.message ?? `HTTP ${res.status}`;
    throw new AppError(502, "payment_provider_error", `Payment provider error: ${msg}`);
  }
  return body as T;
}

export async function createCheckout(
  provider: PaymentProvider,
  secretKey: string,
  p: { order: Order; product: Product; email: string; name?: string | null; phone?: string | null; successUrl: string; cancelUrl: string },
): Promise<CheckoutSession> {
  const { order, product } = p;
  switch (provider) {
    case "PAYSTACK": {
      const body = await call("https://api.paystack.co/transaction/initialize", {
        method: "POST",
        headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          email: p.email, amount: order.amountMinor, currency: order.currency, reference: order.id,
          callback_url: p.successUrl, metadata: { orderId: order.id, product: product.name, quantity: order.quantity },
        }),
      });
      return { checkoutUrl: body.data.authorization_url, providerRef: order.id };
    }
    case "FLUTTERWAVE": {
      const body = await call("https://api.flutterwave.com/v3/payments", {
        method: "POST",
        headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          tx_ref: order.id, amount: order.amountMinor / 100, currency: order.currency, redirect_url: p.successUrl,
          customer: { email: p.email, name: p.name ?? undefined, phonenumber: p.phone ?? undefined },
          customizations: { title: product.name },
        }),
      });
      return { checkoutUrl: body.data.link, providerRef: order.id };
    }
    case "STRIPE": {
      const form = new URLSearchParams({
        mode: "payment",
        success_url: p.successUrl,
        cancel_url: p.cancelUrl,
        customer_email: p.email,
        client_reference_id: order.id,
        "metadata[orderId]": order.id,
        "line_items[0][quantity]": String(order.quantity),
        "line_items[0][price_data][currency]": order.currency.toLowerCase(),
        "line_items[0][price_data][unit_amount]": String(product.priceMinor),
        "line_items[0][price_data][product_data][name]": product.name,
      });
      const body = await call("https://api.stripe.com/v1/checkout/sessions", {
        method: "POST",
        headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: form,
      });
      return { checkoutUrl: body.url, providerRef: body.id };
    }
  }
}

export async function verifyPayment(provider: PaymentProvider, secretKey: string, providerRef: string): Promise<Verification> {
  const auth = { Authorization: `Bearer ${secretKey}` };
  switch (provider) {
    case "PAYSTACK": {
      const b = await call(`https://api.paystack.co/transaction/verify/${encodeURIComponent(providerRef)}`, { headers: auth });
      return { paid: b.data?.status === "success", amountMinor: b.data?.amount, currency: b.data?.currency };
    }
    case "FLUTTERWAVE": {
      const b = await call(`https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(providerRef)}`, { headers: auth });
      return { paid: b.data?.status === "successful", amountMinor: Math.round(Number(b.data?.amount ?? 0) * 100), currency: b.data?.currency };
    }
    case "STRIPE": {
      const b = await call(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(providerRef)}`, { headers: auth });
      return { paid: b.payment_status === "paid", amountMinor: b.amount_total, currency: b.currency?.toUpperCase() };
    }
  }
}
