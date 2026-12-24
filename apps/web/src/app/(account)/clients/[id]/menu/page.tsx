"use client";
import { useCallback, useEffect, useState } from "react";
import { LuClipboardPaste, LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import { Modal } from "@/components/Modal";
import { Photos } from "@/components/Photos";
import { Qr } from "@/components/Qr";
import { PaymentsCard, StoreSettingsCard } from "@/components/tenant/Orders";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Button, Card, Field, Input, PageHeader, Spinner, Textarea } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { shopUrl, toMinor, words } from "@/lib/business";
import { money } from "@/lib/format";
import type { Product } from "@/lib/types";

type Notice = { kind: "error" | "success"; text: string };
const price = (p: Product) => (p.options?.length ? p.options.map((o) => `${o.label} ${money(o.priceMinor, p.currency)}`).join(" · ") : money(p.priceMinor, p.currency));

export default function MenuPage() {
  const { tenant, reload } = useTenant();
  const w = words(tenant);
  const [tab, setTab] = useState<"items" | "shop">("items");
  const [products, setProducts] = useState<Product[] | null>(null);
  const [open, setOpen] = useState<"paste" | "new" | Product | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const manage = can(tenant, "MANAGER");
  const base = `/v1/tenants/${tenant.id}/products`;

  const load = useCallback(async () => {
    try { setProducts(await api<Product[]>(base)); } catch (e) { setNotice({ kind: "error", text: errorText(e) }); setProducts((p) => p ?? []); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  const saved = async (text: string) => { setOpen(null); setNotice({ kind: "success", text }); await Promise.all([load(), reload()]); };
  const change = async (fn: () => Promise<unknown>, text: string) => { try { await fn(); await saved(text); } catch (e) { setNotice({ kind: "error", text: errorText(e) }); } };

  if (!products) return <Spinner />;
  const groups = [...products.reduce((m, p) => m.set(p.category ?? "", [...(m.get(p.category ?? "") ?? []), p]), new Map<string, Product[]>())].sort(([a], [b]) => Number(!a) - Number(!b));
  const add = manage && (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => setOpen("paste")}><LuClipboardPaste />Paste a list</Button>
      <Button onClick={() => setOpen("new")}><LuPlus />Add a {w.item}</Button>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader title={w.page} subtitle="What customers see and order from your shop page." action={products.length > 0 && tab === "items" && add} />
      {notice && <Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Alert>}
      <div className="flex gap-1.5">
        {([["items", `Your ${w.items}`], ["shop", "Shop page & rules"]] as const).map(([k, l]) => (
          <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)} className={`rounded-full border px-4 py-2 text-sm ${tab === k ? "border-brand-500 bg-brand-50 font-medium text-brand-700" : "border-line text-muted hover:text-ink"}`}>{l}</button>
        ))}
      </div>

      {tab === "shop" ? <ShopTab count={products.length} notify={(kind, text) => setNotice({ kind, text })} onSaved={reload} />
        : products.length === 0 ? (
          <div className="glass grid justify-items-center gap-4 rounded-2xl px-6 py-12 text-center">
            <h2 className="text-xl font-semibold">Got a {w.food ? "menu" : "price list"} already?</h2>
            <p className="max-w-md text-sm text-muted">Copy it from WhatsApp, a note or a document and paste it in. It doesn&apos;t need to be neat: we&apos;ll find the names, sizes and prices, and you check them before anything is saved.</p>
            {add}
          </div>
        ) : groups.map(([name, items]) => (
          <section key={name}>
            {(name || groups.length > 1) && <h2 className="mb-2 text-lg font-semibold">{name || "Everything else"}</h2>}
            <ul className="glass divide-y divide-line rounded-2xl">
              {items.map((p) => (
                <li key={p.id} className="flex items-center gap-3 p-3 sm:gap-4 sm:p-4">
                  {p.imageUrls[0] ? <img src={p.imageUrls[0]} alt="" className={`h-16 w-16 shrink-0 rounded-xl object-cover ${p.active ? "" : "opacity-40"}`} />
                    : <button disabled={!manage} onClick={() => setOpen(p)} className="grid h-16 w-16 shrink-0 place-items-center rounded-xl border border-dashed border-line text-center text-[11px] text-muted">{manage ? "Add photo" : ""}</button>}
                  <div className="min-w-0 flex-1">
                    <div className={`font-medium ${p.active ? "" : "text-muted"}`}>{p.name}{!p.active && <span className="ml-2 text-xs font-normal">sold out</span>}</div>
                    <div className="text-sm text-muted">{price(p)}</div>
                    {p.allergens.length > 0 && <div className="text-xs text-muted">Contains {p.allergens.join(", ")}</div>}
                  </div>
                  {manage && <>
                    <span className="hidden sm:block"><Button size="sm" variant="ghost" onClick={() => change(() => api(`${base}/${p.id}`, { method: "PATCH", body: { active: !p.active } }), p.active ? `${p.name} is marked as sold out` : `${p.name} is back on sale`)}>{p.active ? "Mark sold out" : "Put back on sale"}</Button></span>
                    <Button size="sm" variant="secondary" aria-label={`Edit ${p.name}`} onClick={() => setOpen(p)}><LuPencil /></Button>
                  </>}
                </li>
              ))}
            </ul>
          </section>
        ))}

      {open === "paste" && <PasteList onClose={() => setOpen(null)} onSaved={saved} />}
      {open && open !== "paste" && (
        <ItemForm product={open === "new" ? null : open} categories={[...new Set(products.map((p) => p.category).filter((c): c is string => Boolean(c)))]} onClose={() => setOpen(null)} onSaved={saved} />
      )}
    </div>
  );
}

function ItemForm({ product: p, categories, onClose, onSaved }: { product: Product | null; categories: string[]; onClose: () => void; onSaved: (text: string) => Promise<void> }) {
  const { tenant } = useTenant();
  const w = words(tenant);
  const [photos, setPhotos] = useState(p?.imageUrls ?? []);
  const [sizes, setSizes] = useState((p?.options ?? []).map((o) => ({ label: o.label, serves: o.serves ?? "", price: String(o.priceMinor / 100) })));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const url = `/v1/tenants/${tenant.id}/products${p ? `/${p.id}` : ""}`;
  const setSize = (i: number, patch: object) => setSizes((s) => s.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); setError(""); try { await fn(); await onSaved(ok); } catch (e) { setError(errorText(e)); setBusy(false); } };

  return (
    <Modal title={p ? `Edit ${p.name}` : `Add a ${w.item}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const text = (k: string) => String(f.get(k) ?? "").trim();
        const options = sizes.filter((s) => s.label.trim()).map((s) => ({ label: s.label.trim(), serves: s.serves.trim() || undefined, priceMinor: toMinor(s.price) }));
        if (sizes.length && (options.length !== sizes.length || options.some((o) => !(o.priceMinor > 0)))) return setError("Give every size a name and a price, or remove it.");
        if (!options.length && !(toMinor(text("price")) > 0)) return setError("Add a price.");
        run(() => api(url, { method: p ? "PATCH" : "POST", body: {
          name: text("name"), ...(p ? { active: f.get("active") === "on" } : {}), description: text("description") || null, category: text("category") || null, imageUrls: photos, options,
          allergens: text("allergens").split(",").map((s) => s.trim()).filter(Boolean), ...(options.length ? {} : { priceMinor: toMinor(text("price")) }),
        } }), p ? "Changes saved" : `${text("name")} is in your shop`);
      }}>
        <Photos tenantId={tenant.id} value={photos} onChange={setPhotos} max={5} />
        <Field label="Name"><Input name="name" required maxLength={200} defaultValue={p?.name} placeholder={w.food ? "Jollof rice" : "Ankara dress"} /></Field>
        {sizes.length === 0
          ? <Field label={`Price (${tenant.currency})`}><Input name="price" inputMode="decimal" defaultValue={p ? String(p.priceMinor / 100) : ""} placeholder="25" /></Field>
          : (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-medium text-muted">Sizes and prices ({tenant.currency})</legend>
              {sizes.map((s, i) => (
                <div key={i} className="flex gap-2">
                  <Input aria-label="Size" value={s.label} onChange={(e) => setSize(i, { label: e.target.value })} placeholder={w.food ? "Large tray" : "Medium"} />
                  {w.food && <Input aria-label="Serves" value={s.serves} onChange={(e) => setSize(i, { serves: e.target.value })} placeholder="Serves" className="!w-24" />}
                  <Input aria-label="Price" inputMode="decimal" value={s.price} onChange={(e) => setSize(i, { price: e.target.value })} placeholder="Price" className="!w-24" />
                  <button type="button" aria-label="Remove size" onClick={() => setSizes((x) => x.filter((_, n) => n !== i))} className="px-1 text-muted hover:text-ink"><LuTrash2 /></button>
                </div>
              ))}
            </fieldset>
          )}
        <Button type="button" size="sm" variant="secondary" onClick={() => setSizes((s) => [...s, { label: "", serves: "", price: "" }])}><LuPlus />{sizes.length ? "Add another size" : "It comes in different sizes"}</Button>
        <Field label="Description (optional)"><Textarea name="description" rows={2} maxLength={1000} defaultValue={p?.description ?? ""} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Section (optional)"><Input name="category" list="sections" maxLength={60} defaultValue={p?.category ?? ""} placeholder={w.food ? "Rice, Soups, Drinks" : "Dresses, Bags"} /></Field>
          <datalist id="sections">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          {w.food ? <Field label="Allergens"><Input name="allergens" defaultValue={p?.allergens.join(", ")} placeholder="Peanuts, gluten" /></Field> : <input type="hidden" name="allergens" value={p?.allergens.join(",") ?? ""} />}
        </div>
        {p && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={p.active} /> On sale now</label>}
        {error && <Alert>{error}</Alert>}
        <div className="flex items-center justify-between gap-3">
          <Button disabled={busy}>{busy ? "Saving…" : p ? "Save changes" : `Add ${w.item}`}</Button>
          {p && <Button type="button" variant="danger" disabled={busy} onClick={() => { if (confirm(`Delete ${p.name}?`)) run(() => api(url, { method: "DELETE" }), `${p.name} is off your shop`); }}>Delete</Button>}
        </div>
      </form>
    </Modal>
  );
}

interface Found { name: string; category?: string; description?: string; priceMinor: number | null; options: { label: string; serves?: string; priceMinor: number }[]; allergens: string[] }

function PasteList({ onClose, onSaved }: { onClose: () => void; onSaved: (text: string) => Promise<void> }) {
  const { tenant } = useTenant();
  const w = words(tenant);
  const [text, setText] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const read = () => run(async () => {
    const { items } = await api<{ items: Found[] }>(`/v1/tenants/${tenant.id}/ai/menu`, { body: { text } });
    if (!items.length) throw new Error("We couldn't find any items in that. Make sure it has names and prices.");
    setPrices({}); setFound(items);
  });
  const priceOf = (f: Found, i: number) => f.priceMinor ?? toMinor(prices[i]);
  const missing = found?.some((f, i) => !f.options.length && !(priceOf(f, i) > 0));

  return (
    <Modal wide title={found ? "Does this look right?" : `Paste your ${w.food ? "menu" : "price list"}`} onClose={onClose}
      intro={found ? "Check the prices and allergens. Remove anything that's wrong; you can edit the rest later." : "Any format works, even a WhatsApp message."}>
      {!found ? (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); read(); }}>
          <Textarea aria-label="Your list" autoFocus required minLength={3} maxLength={15000} rows={10} value={text} onChange={(e) => setText(e.target.value)}
            placeholder={w.food ? "Jollof rice small tray £25 (feeds 5), big tray £65\nPuff puff 20 pieces £10\nEgusi soup 4 litres 45 pounds, contains fish" : "Ankara dress £45\nHead wrap £12, matching set £50"} />
          {error && <Alert>{error}</Alert>}
          <Button disabled={busy || text.trim().length < 3}>{busy ? "Reading it…" : "Sort it out for me"}</Button>
        </form>
      ) : (
        <div className="space-y-4">
          <ul className="divide-y divide-line">
            {found.map((f, i) => (
              <li key={i} className="flex items-start gap-3 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{f.name}{f.category && <span className="ml-2 text-xs font-normal text-muted">{f.category}</span>}</div>
                  <div className="text-muted">{f.options.map((o) => `${o.label}${o.serves ? ` (serves ${o.serves})` : ""} ${money(o.priceMinor, tenant.currency)}`).join(" · ")}</div>
                  {f.description && <div className="text-xs text-muted">{f.description}</div>}
                  {f.allergens.length > 0 && <div className="text-xs text-muted">Contains {f.allergens.join(", ")}</div>}
                </div>
                {!f.options.length && (f.priceMinor === null
                  ? <Input aria-label={`Price for ${f.name}`} inputMode="decimal" placeholder="Price?" className="!w-24" value={prices[i] ?? ""} onChange={(e) => setPrices((x) => ({ ...x, [i]: e.target.value }))} />
                  : <span className="font-medium tabular-nums">{money(f.priceMinor, tenant.currency)}</span>)}
                <button aria-label={`Remove ${f.name}`} className="p-1 text-muted hover:text-ink" onClick={() => {
                  setFound(found.filter((_, n) => n !== i));
                  setPrices(Object.fromEntries(Object.entries(prices).filter(([k]) => Number(k) !== i).map(([k, v]) => [Number(k) > i ? Number(k) - 1 : Number(k), v])));
                }}><LuTrash2 /></button>
              </li>
            ))}
          </ul>
          {error && <Alert>{error}</Alert>}
          {missing && <p className="text-xs text-muted">Some items had no price. Add one to each, or remove them.</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !found.length || missing} onClick={() => run(async () => {
              const products = found.map((f, i) => ({ name: f.name, category: f.category, description: f.description, allergens: f.allergens, ...(f.options.length ? { options: f.options } : { priceMinor: priceOf(f, i) }) }));
              await api(`/v1/tenants/${tenant.id}/products/import`, { body: { products } });
              await onSaved(`${products.length} ${products.length === 1 ? w.item : w.items} added. Tap "Add photo" to show them off.`);
            })}>{busy ? "Saving…" : `Add ${found.length} ${found.length === 1 ? w.item : w.items}`}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setFound(null)}>Back to my list</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function ShopTab({ count, notify, onSaved }: { count: number; notify: (kind: "error" | "success", text: string) => void; onSaved: () => void }) {
  const { tenant } = useTenant();
  const url = shopUrl(tenant);
  const [qr, setQr] = useState(false);
  return (
    <div className="space-y-5">
      <Card title="Your shop page">
        <div className="flex flex-wrap items-center gap-5">
          {qr && <Qr text={url} label="Code that opens your shop page" />}
          <div className="min-w-52 flex-1 space-y-3">
            <p className="break-all font-medium">{url.replace(/^https?:\/\//, "")}</p>
            <p className="text-sm text-muted">Put this in your Instagram and TikTok bio, your WhatsApp status and on your flyers.{count === 0 && " Add something to sell first."}{!tenant.whatsappNumber && <> Customers can&apos;t order yet: <a className="font-medium text-brand-600 underline" href={`/clients/${tenant.id}/accounts`}>add your WhatsApp number</a>.</>}</p>
            <div className="flex flex-wrap gap-2">
              <a href={url} target="_blank" rel="noreferrer" className="btn-glow inline-flex items-center rounded-full px-3.5 py-1.5 text-xs font-semibold">See it</a>
              <Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(url).then(() => notify("success", "Link copied"), () => notify("error", "Couldn't copy the link"))}>Copy link</Button>
              <Button size="sm" variant="secondary" onClick={() => setQr(!qr)}>{qr ? "Hide code" : "Code for flyers"}</Button>
            </div>
          </div>
        </div>
      </Card>
      {can(tenant, "MANAGER") && <StoreSettingsCard tenant={tenant} notify={notify} onSaved={onSaved} />}
      {can(tenant, "OWNER") && <PaymentsCard tenant={tenant} notify={notify} />}
    </div>
  );
}
