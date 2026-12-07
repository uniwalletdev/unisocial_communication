"use client";
import { useCallback, useEffect, useState } from "react";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Badge, Button, Card, Field, Input, Select, Spinner, Textarea } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { dateTime, money, PLATFORM_LABEL } from "@/lib/format";
import type { Order, Product } from "@/lib/types";

interface PaymentAccount { id: string; provider: string; active: boolean; createdAt: string }
interface Link { id: string; code: string; url: string; platform: string | null; product: { name: string } | null; contentItem: { title: string } | null; _count: { events: number; orders: number } }

/** Parse "45,000" / "45000.50" into minor units. */
const toMinor = (v: FormDataEntryValue | null) => Math.round(Number(String(v ?? "0").replace(/,/g, "")) * 100);

export default function CommercePage() {
  const { tenant } = useTenant();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<PaymentAccount[]>([]);
  const [links, setLinks] = useState<Link[]>([]);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const manage = can(tenant, "MANAGER");
  const owner = can(tenant, "OWNER");
  const storeUrl = typeof window !== "undefined" ? `${window.location.origin}/s/${tenant.slug}` : "";

  const load = useCallback(async () => {
    try {
      const [p, o, l] = await Promise.all([
        api<Product[]>(`/v1/tenants/${tenant.id}/products`),
        api<Order[]>(`/v1/tenants/${tenant.id}/orders`),
        api<Link[]>(`/v1/tenants/${tenant.id}/links`),
      ]);
      setProducts(p); setOrders(o); setLinks(l);
      if (manage) setPayments(await api<PaymentAccount[]>(`/v1/tenants/${tenant.id}/payment-accounts`));
    } catch (e) { setNotice({ kind: "error", text: errorText(e) }); }
  }, [tenant.id, manage]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string, form?: HTMLFormElement) => {
    try { await fn(); setNotice({ kind: "success", text: ok }); form?.reset(); await load(); }
    catch (e) { setNotice({ kind: "error", text: errorText(e) }); }
  };

  if (!products) return <Spinner />;
  const activePayment = payments.find((p) => p.active);

  return (
    <div className="space-y-6">
      {notice && <Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Alert>}

      <Card title="Storefront">
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div>
            <a href={storeUrl} target="_blank" rel="noreferrer" className="font-medium text-brand-600 hover:underline">{storeUrl}</a>
            <p className="mt-1 text-muted">
              Customers can {activePayment ? `pay online (${activePayment.provider.toLowerCase()})` : "not pay online yet"}
              {tenant.whatsappNumber ? " or chat to buy on WhatsApp" : ""}. Posts that promote a product get a tracked link here automatically.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => navigator.clipboard.writeText(storeUrl).then(() => setNotice({ kind: "success", text: "Store link copied – use it in bios" }))}>Copy link</Button>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={`Products (${products.length})`} className="lg:col-span-2">
          {products.length === 0 ? <p className="text-sm text-muted">Add products so posts can link straight to them.</p> : (
            <ul className="divide-y divide-line">
              {products.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="flex items-center gap-3">
                    {p.imageUrls[0] ? <img src={p.imageUrls[0]} alt="" className="h-10 w-10 rounded-md object-cover" /> : <div className="h-10 w-10 rounded-md bg-canvas" />}
                    <div><div className="font-medium">{p.name}</div><div className="text-xs text-muted">{money(p.priceMinor, p.currency)}{!p.active && " · hidden"}</div></div>
                  </div>
                  {manage && (
                    <Button size="sm" variant="ghost" onClick={() => run(() => api(`/v1/tenants/${tenant.id}/products/${p.id}`, { method: "PATCH", body: { active: !p.active } }), p.active ? "Hidden from store" : "Visible in store")}>
                      {p.active ? "Hide" : "Show"}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {manage && (
          <Card title="Add product">
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              const images = String(f.get("images") ?? "").split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
              run(() => api(`/v1/tenants/${tenant.id}/products`, {
                body: { name: f.get("name"), priceMinor: toMinor(f.get("price")), description: f.get("description") || null, imageUrls: images },
              }), "Product added", form);
            }}>
              <Field label="Name"><Input name="name" required /></Field>
              <Field label={`Price (${tenant.currency})`}><Input name="price" inputMode="decimal" required placeholder="45000" /></Field>
              <Field label="Description"><Textarea name="description" rows={2} /></Field>
              <Field label="Image URLs"><Textarea name="images" rows={2} /></Field>
              <Button size="sm">Add product</Button>
            </form>
          </Card>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Orders" className="lg:col-span-2">
          {orders.length === 0 ? <p className="text-sm text-muted">No orders yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="pb-2 font-medium">Date</th><th className="pb-2 font-medium">Item</th><th className="pb-2 font-medium">Channel</th><th className="pb-2 font-medium">From</th><th className="pb-2 text-right font-medium">Amount</th><th className="pb-2 font-medium">Status</th></tr></thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} className="border-t border-line">
                      <td className="py-2 text-xs text-muted">{dateTime(o.createdAt)}</td>
                      <td className="py-2">{o.quantity} × {o.product?.name ?? "—"}<div className="text-xs text-muted">{o.customerName}</div></td>
                      <td className="py-2 text-xs">{o.channel.toLowerCase()}</td>
                      <td className="py-2 text-xs">{o.link ? `${PLATFORM_LABEL[o.link.platform ?? "DIRECT"] ?? "link"} · ${o.link.code}` : "—"}</td>
                      <td className="py-2 text-right tabular-nums">{money(o.amountMinor, o.currency)}</td>
                      <td className="py-2"><Badge>{o.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {manage && (
          <Card title="Record a WhatsApp / DM sale">
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              run(() => api(`/v1/tenants/${tenant.id}/orders`, {
                body: {
                  productId: f.get("productId") || undefined, quantity: Number(f.get("quantity") || 1), channel: f.get("channel"),
                  refCode: f.get("ref") || undefined, customerName: f.get("customer") || undefined,
                  amountMinor: f.get("amount") ? toMinor(f.get("amount")) : undefined,
                },
              }), "Sale recorded", form);
            }}>
              <Field label="Product"><Select name="productId"><option value="">— custom amount —</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Qty"><Input name="quantity" type="number" min={1} defaultValue={1} /></Field>
                <Field label="Channel"><Select name="channel"><option value="WHATSAPP">WhatsApp</option><option value="DM">DM</option><option value="OTHER">Other</option></Select></Field>
              </div>
              <Field label="Ref code" hint="From the customer's WhatsApp message – credits the post that sold it"><Input name="ref" /></Field>
              <Field label="Customer"><Input name="customer" /></Field>
              <Field label="Amount (if no product)"><Input name="amount" inputMode="decimal" /></Field>
              <Button size="sm">Record sale</Button>
            </form>
          </Card>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Tracked links" className="lg:col-span-2">
          {links.length === 0 ? <p className="text-sm text-muted">Links are created when you schedule posts that promote a product.</p> : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted"><tr><th className="pb-2 font-medium">Link</th><th className="pb-2 font-medium">Used in</th><th className="pb-2 text-right font-medium">Events</th><th className="pb-2 text-right font-medium">Orders</th></tr></thead>
              <tbody>
                {links.map((l) => (
                  <tr key={l.id} className="border-t border-line">
                    <td className="py-2"><a className="text-brand-600 hover:underline" href={l.url} target="_blank" rel="noreferrer">{l.code}</a></td>
                    <td className="py-2 text-xs">{l.contentItem?.title ?? l.product?.name ?? "custom"}{l.platform ? ` · ${PLATFORM_LABEL[l.platform]}` : ""}</td>
                    <td className="py-2 text-right tabular-nums">{l._count.events}</td>
                    <td className="py-2 text-right tabular-nums">{l._count.orders}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        {owner && tenant.modules.includes("SELL") && (
          <Card title="Online payments">
            <p className="mb-3 text-sm text-muted">Use the client&apos;s own payment account. Money goes straight to them, never through the platform.</p>
            {payments.map((p) => <div key={p.id} className="mb-2 text-sm">{p.provider.toLowerCase()} <Badge tone={p.active ? "CONNECTED" : undefined}>{p.active ? "active" : "inactive"}</Badge></div>)}
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              run(() => api(`/v1/tenants/${tenant.id}/payment-accounts/${f.get("provider")}`, { method: "PUT", body: { secretKey: f.get("secretKey") } }), "Payment account saved", form);
            }}>
              <Field label="Provider"><Select name="provider"><option value="PAYSTACK">Paystack</option><option value="FLUTTERWAVE">Flutterwave</option><option value="STRIPE">Stripe</option></Select></Field>
              <Field label="Secret key" hint="Stored encrypted. Use a restricted key where the provider supports it."><Input name="secretKey" type="password" required autoComplete="off" /></Field>
              <Button size="sm">Save</Button>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
