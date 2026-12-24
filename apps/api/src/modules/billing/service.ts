import type { BillingStatus, Tenant } from "../../generated/prisma/client.js";
import { config } from "../../config.js";
import { audit } from "../../lib/audit.js";
import { AppError, conflict } from "../../lib/errors.js";
import { firstInPeriod, forgetPeriod, mailConfigured, sendMail } from "../../lib/mailer.js";
import { allowedModules, isPaidPlan, PAID_PLANS, TRIAL_DAYS, type PaidPlan } from "../../lib/plans.js";
import { prisma } from "../../lib/prisma.js";
import { stripe, type StripeSubscription } from "./stripe.js";

const pounds = (minor: number) => `£${minor % 100 ? (minor / 100).toFixed(2) : minor / 100}`;
const isLive = (t: Pick<Tenant, "billingStatus">) => ["TRIALING", "ACTIVE", "PAST_DUE"].includes(t.billingStatus ?? "");

const priceForm = (prefix: string, plan: PaidPlan): Record<string, string> => ({
  [`${prefix}[currency]`]: "gbp",
  [`${prefix}[unit_amount]`]: String(PAID_PLANS[plan].priceMinor),
  [`${prefix}[recurring][interval]`]: "month",
});

/** Stripe's own page collects the card; we never see it. */
export async function startCheckout(tenant: Tenant, email: string, plan: PaidPlan, origin: string) {
  if (tenant.billingStatus === null) throw conflict("This account is looked after by the UniSocial team, so there's nothing to pay here");
  if (isLive(tenant)) throw conflict("You already have a plan. Use Change plan instead.");
  const price = pounds(PAID_PLANS[plan].priceMinor);
  const back = `${origin}/clients/${tenant.id}/billing`;
  const session = await stripe<{ url: string }>("POST", "/checkout/sessions", {
    mode: "subscription",
    client_reference_id: tenant.id,
    ...(tenant.stripeCustomerId ? { customer: tenant.stripeCustomerId } : { customer_email: email }),
    payment_method_collection: "always",
    "line_items[0][quantity]": "1",
    ...priceForm("line_items[0][price_data]", plan),
    "line_items[0][price_data][product_data][name]": "UniSocial subscription",
    "subscription_data[metadata][tenantId]": tenant.id,
    "subscription_data[metadata][plan]": plan,
    ...(tenant.trialUsed ? {} : {
      "subscription_data[trial_period_days]": String(TRIAL_DAYS),
      "subscription_data[trial_settings][end_behavior][missing_payment_method]": "cancel",
    }),
    "custom_text[submit][message]": tenant.trialUsed
      ? `${PAID_PLANS[plan].name}: ${price} a month until you cancel. Cancel any time under Plan & billing.`
      : `${PAID_PLANS[plan].name}: free for ${TRIAL_DAYS} days, then ${price} a month until you cancel. Cancel any time under Plan & billing.`,
    success_url: `${back}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: back,
  });
  return { url: session.url };
}

/** Stripe's page for updating the card, seeing invoices and cancelling. */
export async function openPortal(tenant: Tenant, origin: string) {
  if (!tenant.stripeCustomerId) throw conflict("There's no plan on this account yet");
  const s = await stripe<{ url: string }>("POST", "/billing_portal/sessions", {
    customer: tenant.stripeCustomerId, return_url: `${origin}/clients/${tenant.id}/billing`,
  });
  return { url: s.url };
}

export async function changePlan(tenant: Tenant, plan: PaidPlan) {
  if (!isLive(tenant) || !tenant.stripeSubscriptionId) throw conflict("Choose a plan first");
  const sub = await stripe<StripeSubscription>("GET", `/subscriptions/${encodeURIComponent(tenant.stripeSubscriptionId)}`);
  const item = sub.items.data[0];
  if (!item) throw new AppError(502, "billing_error", "The payment provider had a problem – please try again");
  const updated = await stripe<StripeSubscription>("POST", `/subscriptions/${encodeURIComponent(sub.id)}`, {
    "items[0][id]": item.id,
    ...priceForm("items[0][price_data]", plan),
    "items[0][price_data][product]": item.price.product,
    "metadata[plan]": plan,
    proration_behavior: "create_prorations",
  });
  return applySubscription(updated);
}

export async function cancelPlan(tenant: Tenant, resume = false) {
  if (!isLive(tenant) || !tenant.stripeSubscriptionId) throw conflict("There's no plan to change");
  return applySubscription(await stripe<StripeSubscription>("POST", `/subscriptions/${encodeURIComponent(tenant.stripeSubscriptionId)}`, {
    cancel_at_period_end: String(!resume),
  }));
}

const STATUS: Record<StripeSubscription["status"], BillingStatus | null> = {
  trialing: "TRIALING", active: "ACTIVE", past_due: "PAST_DUE",
  unpaid: "CANCELED", canceled: "CANCELED", incomplete_expired: "CANCELED", paused: "CANCELED",
  incomplete: null, // first payment not finished yet
};
const date = (s: number | null) => (s ? new Date(s * 1000) : null);

/** Always read the latest state from Stripe, because its messages can arrive late or out of order. */
export async function syncSubscription(id: string) {
  return applySubscription(await stripe<StripeSubscription>("GET", `/subscriptions/${encodeURIComponent(id)}`));
}

async function applySubscription(sub: StripeSubscription): Promise<Tenant | null> {
  const status = STATUS[sub.status];
  const tenant = sub.metadata.tenantId ? await prisma.tenant.findUnique({ where: { id: sub.metadata.tenantId } }) : null;
  if (!tenant || !status || tenant.billingStatus === null) return tenant;
  if (tenant.stripeSubscriptionId && tenant.stripeSubscriptionId !== sub.id) {
    if (status === "CANCELED") return tenant; // an old plan ending
    if (isLive(tenant)) {
      // Paid twice, e.g. checkout finished in two tabs. Keep the first and stop the second.
      await stripe("DELETE", `/subscriptions/${encodeURIComponent(sub.id)}`);
      await audit({ action: "billing.duplicate_cancelled", tenantId: tenant.id });
      return tenant;
    }
  }
  const plan = isPaidPlan(sub.metadata.plan ?? "") ? (sub.metadata.plan as PaidPlan) : tenant.plan;
  const starting = !isLive(tenant) && status !== "CANCELED";
  const updated = await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      billingStatus: status, stripeCustomerId: sub.customer, stripeSubscriptionId: sub.id, plan,
      trialUsed: true, trialEndsAt: date(sub.trial_end),
      billingEndsAt: status === "CANCELED" ? null : date(sub.cancel_at ?? (sub.cancel_at_period_end ? sub.current_period_end : null)),
      ...(starting || plan !== tenant.plan ? { modules: allowedModules(plan) } : {}),
      ...(tenant.autopilotLevel === "AUTOPILOT" && !allowedModules(plan).includes("GROW") ? { autopilotLevel: "ASSISTED" as const } : {}),
      ...(starting && tenant.status === "ONBOARDING" ? { status: "ACTIVE" as const } : {}),
    },
  });
  if (status !== tenant.billingStatus || plan !== tenant.plan) {
    await audit({ action: "billing.update", tenantId: tenant.id, data: { status, plan } });
  }
  return updated;
}

/** Tell owners before the free days end, with the price and how to cancel. */
export async function sendTrialReminder(subscriptionId: string) {
  const tenant = await syncSubscription(subscriptionId);
  if (!tenant?.trialEndsAt || tenant.billingStatus !== "TRIALING" || tenant.billingEndsAt || !isPaidPlan(tenant.plan)) return;
  if (!mailConfigured()) {
    console.warn(`[billing] trial reminder NOT sent for ${tenant.id}: email isn't set up`);
    return;
  }
  const owners = await prisma.membership.findMany({ where: { tenantId: tenant.id, role: "OWNER" }, include: { user: true } });
  const when = tenant.trialEndsAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: tenant.timezone });
  for (const { user } of owners) {
    const once = `trial-reminder:${subscriptionId}:${user.id}`;
    if (!(await firstInPeriod(once, 30 * 24 * 3600))) continue;
    await sendMail({
      to: user.email,
      subject: `Your UniSocial free trial ends on ${when}`,
      lines: [
        `Hi ${user.name},`,
        `The free trial for ${tenant.name} ends on ${when}. Your ${PAID_PLANS[tenant.plan].name} plan then starts at ${pounds(PAID_PLANS[tenant.plan].priceMinor)} a month, charged to the card you added, until you cancel.`,
        "If you don't want to carry on, cancel under Plan & billing before then and you won't be charged.",
      ],
      button: { label: "Plan & billing", url: `${new URL(config.WEB_PUBLIC_URL).origin}/clients/${tenant.id}/billing` },
    }).catch(async (e) => {
      await forgetPeriod(once); // so Stripe's retry sends it
      throw e;
    });
  }
}
