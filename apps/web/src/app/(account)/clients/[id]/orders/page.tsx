"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { LuPlus } from "react-icons/lu";
import { Modal } from "@/components/Modal";
import { OrdersCard, PrepListCard } from "@/components/tenant/Orders";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Button, Field, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { toMinor } from "@/lib/business";
import type { Order, Product } from "@/lib/types";

export default function OrdersPage() {
  const { tenant } = useTenant();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const manage = can(tenant, "MANAGER");
  const load = useCallback(async () => {
    try { setOrders(await api<Order[]>(`/v1/tenants/${tenant.id}/orders`)); setRefreshKey((k) => k + 1); }
    catch (e) { setNotice({ kind: "error", text: errorText(e) }); setOrders((o) => o ?? []); }
  }, [tenant.id]);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);
  if (!orders) return <Spinner />;
  const dated = orders.some((o) => o.eventDate);

  return (
    <div className="space-y-5">
      <PageHeader title="Orders" subtitle="From your shop page, your messages, and sales you add yourself." action={manage && <Button variant="secondary" onClick={() => setAdding(true)}><LuPlus />Add a sale</Button>} />
      {notice && <Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Alert>}
      {orders.length === 0 ? (
        <div className="glass grid justify-items-center gap-3 rounded-2xl px-6 py-12 text-center">
          <h2 className="text-xl font-semibold">No orders yet</h2>
          <p className="max-w-md text-sm text-muted">{tenant.whatsappNumber ? "Share your shop page to get your first one. Orders appear here and in your WhatsApp." : "Add your WhatsApp number so customers can send you orders."}</p>
          <Link className="btn-glow rounded-full px-5 py-2.5 text-sm font-semibold" href={`/clients/${tenant.id}/${tenant.whatsappNumber ? "menu" : "accounts"}`}>{tenant.whatsappNumber ? "Get my shop link" : "Add my number"}</Link>
        </div>
      ) : (
        <div className={dated ? "grid items-start gap-5 lg:grid-cols-3" : ""}>
          <OrdersCard tenant={tenant} orders={orders} manage={manage} onChange={load} className="lg:col-span-2" notify={(kind, text) => setNotice({ kind, text })} />
          {dated && <PrepListCard tenant={tenant} refreshKey={refreshKey} />}
        </div>
      )}
      {adding && <AddSale onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setNotice({ kind: "success", text: "Sale added" }); load(); }} />}
    </div>
  );
}

function AddSale({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { tenant } = useTenant();
  const [products, setProducts] = useState<Product[]>([]);
  const [picked, setPicked] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { api<Product[]>(`/v1/tenants/${tenant.id}/products`).then(setProducts).catch(() => {}); }, [tenant.id]);
  const sizes = products.find((p) => p.id === picked)?.options ?? [];
  return (
    <Modal title="Add a sale" intro="For orders you took in a chat, by phone or in person." onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setError("");
        const f = new FormData(e.currentTarget);
        const quantity = Number(f.get("quantity") || 1);
        const typed = String(f.get("amount") ?? "").trim();
        if (!typed && (!picked || sizes.length > 1)) return setError("Add how much they paid.");
        try {
          await api(`/v1/tenants/${tenant.id}/orders`, { body: {
            productId: picked || undefined, quantity, channel: f.get("channel"), paid: f.get("paid") === "on",
            customerName: f.get("customer") || undefined, amountMinor: typed ? toMinor(typed) : undefined, refCode: String(f.get("ref") ?? "").trim() || undefined,
          } });
          onSaved();
        } catch (err) { setError(errorText(err)); }
      }}>
        <Field label="What did they buy?"><Select value={picked} onChange={(e) => setPicked(e.target.value)}><option value="">Something else</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="How many"><Input name="quantity" type="number" min={1} defaultValue={1} /></Field>
          <Field label={`Total (${tenant.currency})`} hint={picked && sizes.length <= 1 ? "Leave blank to use the usual price" : undefined}><Input name="amount" inputMode="decimal" /></Field>
          <Field label="Customer"><Input name="customer" /></Field>
          <Field label="Where"><Select name="channel"><option value="WHATSAPP">WhatsApp</option><option value="DM">Instagram or Facebook</option><option value="OTHER">Phone or in person</option></Select></Field>
        </div>
        <Field label="Ref code (optional)" hint="If their message had one, it shows which post made the sale"><Input name="ref" /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="paid" defaultChecked /> They&apos;ve paid</label>
        {error && <Alert>{error}</Alert>}
        <Button>Add sale</Button>
      </form>
    </Modal>
  );
}
