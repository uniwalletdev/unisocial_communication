import type { Order, Tenant } from "../../generated/prisma/client.js";
import { audit } from "../../lib/audit.js";
import { decrypt } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { verifyPayment } from "./payments.js";

export function whatsappUrl(number: string, message: string) {
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

/** Mark an order paid exactly once and record the attributed revenue event. */
export async function markOrderPaid(order: Order) {
  const { count } = await prisma.order.updateMany({
    where: { id: order.id, status: { not: "PAID" } },
    data: { status: "PAID", paidAt: new Date() },
  });
  if (count === 0) return false;
  await prisma.trackingEvent.create({
    data: { tenantId: order.tenantId, type: "ORDER_PAID", orderId: order.id, productId: order.productId, linkId: order.linkId, valueMinor: order.amountMinor },
  });
  await audit({ action: "order.paid", tenantId: order.tenantId, entity: "Order", entityId: order.id, data: { amountMinor: order.amountMinor, currency: order.currency } });
  return true;
}

/** Ask the provider whether a pending order was paid (used after redirect and by webhooks). */
export async function reconcileOrder(tenant: Tenant, order: Order) {
  if (order.status === "PAID" || !order.provider || !order.providerRef) return order.status === "PAID";
  const account = await prisma.paymentAccount.findUnique({ where: { tenantId_provider: { tenantId: tenant.id, provider: order.provider } } });
  if (!account) return false;
  const v = await verifyPayment(order.provider, decrypt(account.secretKeyEnc), order.providerRef);
  // Accept only full payment in the order currency.
  if (v.paid && (v.amountMinor === undefined || v.amountMinor >= order.amountMinor) && (!v.currency || v.currency.toUpperCase() === order.currency)) {
    await markOrderPaid(order);
    return true;
  }
  return false;
}

/** Short, readable order reference shown to customers and in WhatsApp, e.g. "K3P9QZ". */
export const orderRef = (orderId: string) => orderId.slice(-6).toUpperCase();
