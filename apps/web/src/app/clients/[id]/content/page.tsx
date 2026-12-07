"use client";
import { useCallback, useEffect, useState } from "react";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Badge, Button, Card, Empty, Field, Input, Select, Spinner, Textarea } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { dateTime, PLATFORM_LABEL } from "@/lib/format";
import type { ContentItem, Product, SocialAccount } from "@/lib/types";

const FILTERS = [
  { id: "", label: "All" },
  { id: "PENDING_APPROVAL", label: "Needs approval" },
  { id: "DRAFT", label: "Drafts" },
  { id: "APPROVED", label: "Approved" },
  { id: "SCHEDULED", label: "Scheduled" },
  { id: "PUBLISHED", label: "Published" },
  { id: "FAILED", label: "Failed" },
];
const TYPES = ["POST", "CAROUSEL", "REEL", "STORY", "VIDEO"];
const lines = (v: FormDataEntryValue | null) => String(v ?? "").split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
const inAnHour = () => {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

export default function ContentPage() {
  const { tenant } = useTenant();
  const [filter, setFilter] = useState("");
  const [items, setItems] = useState<ContentItem[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [panel, setPanel] = useState<"none" | "new" | "ai">("none");
  const [notice, setNotice] = useState<{ kind: "error" | "success" | "info"; text: string } | null>(null);
  const manage = can(tenant, "MANAGER");
  const approve = can(tenant, "APPROVER");
  const aiEnabled = tenant.modules.includes("CREATE");

  const load = useCallback(async () => {
    try {
      setItems(await api<ContentItem[]>(`/v1/tenants/${tenant.id}/content${filter ? `?status=${filter}` : ""}`));
    } catch (e) { setNotice({ kind: "error", text: errorText(e) }); }
  }, [tenant.id, filter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api<Product[]>(`/v1/tenants/${tenant.id}/products`).then(setProducts).catch(() => {});
    api<SocialAccount[]>(`/v1/tenants/${tenant.id}/social-accounts`).then(setAccounts).catch(() => {});
  }, [tenant.id]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) setNotice({ kind: "success", text: ok });
      await load();
    } catch (e) { setNotice({ kind: "error", text: errorText(e) }); }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button key={f.id} onClick={() => setFilter(f.id)} className={`rounded-full px-3 py-1 text-xs ${filter === f.id ? "bg-ink text-white" : "bg-white text-muted ring-1 ring-line hover:text-ink"}`}>{f.label}</button>
          ))}
        </div>
        {manage && (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setPanel(panel === "new" ? "none" : "new")}>+ New post</Button>
            {aiEnabled && <Button onClick={() => setPanel(panel === "ai" ? "none" : "ai")}>✦ Generate with AI</Button>}
          </div>
        )}
      </div>

      {notice && <Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Alert>}
      {panel === "new" && <NewPost tenantId={tenant.id} products={products} onDone={(msg) => { setPanel("none"); setNotice({ kind: "success", text: msg }); load(); }} />}
      {panel === "ai" && <Generate tenantId={tenant.id} products={products} autopilot={tenant.autopilotLevel === "AUTOPILOT"} onDone={(msg) => { setPanel("none"); setNotice({ kind: "success", text: msg }); load(); }} />}

      {!items ? <Spinner /> : items.length === 0 ? (
        <Empty title="Nothing here yet">{aiEnabled ? "Generate a week of on-brand posts with AI, or create one yourself." : "Create the first post."}</Empty>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <ContentCard key={item.id} item={item} accounts={accounts} manage={manage} approve={approve} act={act} tenantId={tenant.id} />
          ))}
        </div>
      )}
    </div>
  );
}

function ContentCard({ item, accounts, manage, approve, act, tenantId }: {
  item: ContentItem; accounts: SocialAccount[]; manage: boolean; approve: boolean; tenantId: string;
  act: (fn: () => Promise<unknown>, ok?: string) => Promise<void>;
}) {
  const [open, setOpen] = useState<"none" | "schedule" | "edit" | "details">("none");
  const base = `/v1/tenants/${tenantId}/content/${item.id}`;
  const schedulable = ["APPROVED", "SCHEDULED", "PARTIALLY_PUBLISHED", "FAILED"].includes(item.status);

  return (
    <article id={item.id} className="rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{item.title}</h3>
            <Badge>{item.status}</Badge>
            {item.source === "AI" && <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-700">AI</span>}
            <span className="text-xs text-muted">{item.type.toLowerCase()}{item.product ? ` · promotes ${item.product.name}` : ""}</span>
          </div>
          <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-ink/80">{item.caption}</p>
          {item.hashtags.length > 0 && <p className="mt-1 text-xs text-brand-600">{item.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ")}</p>}
          {item.rejectReason && <p className="mt-2 text-xs text-red-700">Rejected: {item.rejectReason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {manage && ["DRAFT", "REJECTED"].includes(item.status) && <Button size="sm" onClick={() => act(() => api(`${base}/submit`, { method: "POST" }), "Submitted")}>Submit</Button>}
          {approve && item.status === "PENDING_APPROVAL" && (
            <>
              <Button size="sm" onClick={() => act(() => api(`${base}/approve`, { method: "POST" }), "Approved – ready to schedule")}>Approve</Button>
              <Button size="sm" variant="danger" onClick={() => { const reason = prompt("What should change?"); if (reason) act(() => api(`${base}/reject`, { body: { reason } }), "Sent back with feedback"); }}>Reject</Button>
            </>
          )}
          {manage && schedulable && <Button size="sm" variant="secondary" onClick={() => setOpen(open === "schedule" ? "none" : "schedule")}>Schedule</Button>}
          {manage && item.status === "SCHEDULED" && <Button size="sm" variant="ghost" onClick={() => act(() => api(`${base}/cancel`, { method: "POST" }), "Schedule cancelled")}>Cancel</Button>}
          {manage && !["PUBLISHED", "PUBLISHING", "PARTIALLY_PUBLISHED"].includes(item.status) && <Button size="sm" variant="ghost" onClick={() => setOpen(open === "edit" ? "none" : "edit")}>Edit</Button>}
          <Button size="sm" variant="ghost" onClick={() => setOpen(open === "details" ? "none" : "details")}>{open === "details" ? "Hide" : "Details"}</Button>
        </div>
      </div>

      {item.publishJobs.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {item.publishJobs.map((j) => (
            <li key={j.id} className="rounded-lg bg-canvas px-2.5 py-1.5 text-xs" title={j.error ?? undefined}>
              <span className="font-medium">{PLATFORM_LABEL[j.socialAccount.platform]}</span> <span className="text-muted">{j.socialAccount.handle}</span>{" "}
              <Badge>{j.status}</Badge>{" "}
              {j.status === "QUEUED" && <span className="text-muted">{dateTime(j.scheduledAt)}</span>}
              {j.externalUrl && <a href={j.externalUrl} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">view post ↗</a>}
              {j.error && j.status !== "PUBLISHED" && <div className="mt-0.5 max-w-md text-red-700">{j.error}</div>}
            </li>
          ))}
        </ul>
      )}

      {open === "schedule" && <ScheduleForm item={item} accounts={accounts} onSubmit={(body) => act(() => api(`${base}/schedule`, { body }), body.scheduledAt ? "Scheduled" : "Publishing now").then(() => setOpen("none"))} />}
      {open === "edit" && <EditForm item={item} onSubmit={(body) => act(() => api(base, { method: "PATCH", body }), "Saved").then(() => setOpen("none"))} />}
      {open === "details" && (
        <div className="mt-4 space-y-3 border-t border-line pt-4 text-sm">
          {item.reelScript && <div><div className="mb-1 text-xs font-medium text-muted">Reel script / media brief</div><p className="whitespace-pre-line">{item.reelScript}</p></div>}
          {item.mediaUrls.length > 0 && <div className="flex flex-wrap gap-2">{item.mediaUrls.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer" className="text-xs text-brand-600 hover:underline">{u.split("/").pop()}</a>)}</div>}
          {item.variants.map((v) => (
            <div key={v.platform}>
              <div className="mb-1 text-xs font-medium text-muted">{PLATFORM_LABEL[v.platform]} version</div>
              <p className="whitespace-pre-line">{v.caption}</p>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

function ScheduleForm({ item, accounts, onSubmit }: { item: ContentItem; accounts: SocialAccount[]; onSubmit: (b: { accountIds: string[]; scheduledAt?: string }) => void }) {
  const usable = accounts.filter((a) => a.status === "CONNECTED");
  const [selected, setSelected] = useState<string[]>(usable.map((a) => a.id));
  const [when, setWhen] = useState(inAnHour());
  if (usable.length === 0) return <div className="mt-4"><Alert kind="info">Connect a social account first (Social accounts tab).</Alert></div>;
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  return (
    <div className="mt-4 space-y-3 rounded-lg bg-canvas p-4">
      <div className="text-xs font-medium text-muted">Post “{item.title}” to</div>
      <div className="flex flex-wrap gap-2">
        {usable.map((a) => (
          <label key={a.id} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-sm ${selected.includes(a.id) ? "border-brand-500 bg-white" : "border-line bg-white/60 text-muted"}`}>
            <input type="checkbox" className="mr-2" checked={selected.includes(a.id)} onChange={() => toggle(a.id)} />
            {PLATFORM_LABEL[a.platform]} {a.handle}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="When (your local time)"><Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
        <Button size="sm" disabled={!selected.length} onClick={() => onSubmit({ accountIds: selected, scheduledAt: new Date(when).toISOString() })}>Schedule</Button>
        <Button size="sm" variant="secondary" disabled={!selected.length} onClick={() => onSubmit({ accountIds: selected })}>Publish now</Button>
      </div>
    </div>
  );
}

function EditForm({ item, onSubmit }: { item: ContentItem; onSubmit: (b: Record<string, unknown>) => void }) {
  return (
    <form className="mt-4 space-y-3 rounded-lg bg-canvas p-4" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      onSubmit({ title: f.get("title"), caption: f.get("caption"), hashtags: lines(f.get("hashtags")), mediaUrls: lines(f.get("media")) });
    }}>
      <Field label="Title"><Input name="title" defaultValue={item.title} required /></Field>
      <Field label="Caption"><Textarea name="caption" defaultValue={item.caption} rows={5} required /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Hashtags"><Input name="hashtags" defaultValue={item.hashtags.join(", ")} /></Field>
        <Field label="Media URLs" hint="One per line or comma separated"><Textarea name="media" rows={2} defaultValue={item.mediaUrls.join("\n")} /></Field>
      </div>
      <Button size="sm">Save changes</Button>
    </form>
  );
}

function NewPost({ tenantId, products, onDone }: { tenantId: string; products: Product[]; onDone: (msg: string) => void }) {
  const [error, setError] = useState("");
  return (
    <Card title="New post">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        try {
          await api(`/v1/tenants/${tenantId}/content`, {
            body: {
              title: f.get("title"), type: f.get("type"), caption: f.get("caption"),
              hashtags: lines(f.get("hashtags")), mediaUrls: lines(f.get("media")),
              productId: f.get("productId") || null,
            },
          });
          onDone("Post created");
        } catch (err) { setError(errorText(err)); }
      }}>
        {error && <Alert>{error}</Alert>}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Title (internal)"><Input name="title" required /></Field>
          <Field label="Format"><Select name="type">{TYPES.map((t) => <option key={t} value={t}>{t.toLowerCase()}</option>)}</Select></Field>
          <Field label="Promotes product" hint="Adds a tracked buy link"><Select name="productId"><option value="">— none —</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        </div>
        <Field label="Caption"><Textarea name="caption" required rows={5} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Hashtags" hint="Comma separated"><Input name="hashtags" /></Field>
          <Field label="Image / video URLs" hint="Instagram needs media; TikTok & YouTube need a video"><Textarea name="media" rows={2} /></Field>
        </div>
        <Button>Create post</Button>
      </form>
    </Card>
  );
}

function Generate({ tenantId, products, autopilot, onDone }: { tenantId: string; products: Product[]; autopilot: boolean; onDone: (msg: string) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Generate a content plan with AI">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        setError("");
        try {
          const productId = String(f.get("productId") || "");
          const res = await api<{ strategy: string; items: ContentItem[] }>(`/v1/tenants/${tenantId}/ai/generate`, {
            body: {
              goal: f.get("goal"), count: Number(f.get("count")), notes: f.get("notes") || undefined,
              productIds: productId ? [productId] : undefined, autoSchedule: f.get("autoSchedule") === "on",
            },
          });
          onDone(`${res.items.length} posts created. Strategy: ${res.strategy}`);
        } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
      }}>
        {error && <Alert>{error}</Alert>}
        <p className="text-sm text-muted">Uses the brand voice, products and best-performing posts. {autopilot ? "This client is on autopilot: clean posts are approved automatically." : "Posts go to the approval queue first."}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Goal"><Input name="goal" defaultValue="Drive traffic and sales this week" required /></Field>
          <Field label="Number of posts"><Input name="count" type="number" min={1} max={14} defaultValue={5} /></Field>
          <Field label="Focus product"><Select name="productId"><option value="">All active products</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        </div>
        <Field label="Notes for the AI (optional)"><Textarea name="notes" rows={2} placeholder="e.g. Mention free delivery in Lagos this weekend" /></Field>
        {autopilot && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="autoSchedule" defaultChecked /> Schedule approved posts at the best suggested times</label>}
        <Button disabled={busy}>{busy ? "Writing posts… (can take a minute)" : "Generate"}</Button>
      </form>
    </Card>
  );
}
