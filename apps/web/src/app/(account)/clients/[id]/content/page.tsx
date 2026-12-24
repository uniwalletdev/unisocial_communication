"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { LuCalendarClock, LuPlus, LuShare2, LuSparkles } from "react-icons/lu";
import { Modal } from "@/components/Modal";
import { NetworkIcon } from "@/components/Networks";
import { Photos } from "@/components/Photos";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Badge, Button, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { shopUrl } from "@/lib/business";
import { dateTime, PLATFORM_LABEL } from "@/lib/format";
import type { ContentItem, Product, SocialAccount } from "@/lib/types";

const FILTERS: { label: string; has: string[] }[] = [
  { label: "All", has: [] },
  { label: "To check", has: ["DRAFT", "PENDING_APPROVAL", "REJECTED"] },
  { label: "Ready", has: ["APPROVED"] },
  { label: "Scheduled", has: ["SCHEDULED", "PUBLISHING"] },
  { label: "Posted", has: ["PUBLISHED", "PARTIALLY_PUBLISHED"] },
  { label: "Didn't send", has: ["FAILED", "PARTIALLY_PUBLISHED"] },
];
const STATUS: Record<string, string> = { DRAFT: "To check", PENDING_APPROVAL: "To check", REJECTED: "Needs changes", APPROVED: "Ready", SCHEDULED: "Scheduled", PUBLISHING: "Sending", PUBLISHED: "Posted", PARTIALLY_PUBLISHED: "Partly posted", FAILED: "Didn't send" };
const isVideo = (u: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);
const tagsOf = (i: { hashtags: string[] }) => i.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
const splitTags = (v: FormDataEntryValue | null) => String(v ?? "").split(/[\s,]+/).map((s) => s.replace(/^#/, "").trim()).filter(Boolean).slice(0, 30);
const inAnHour = () => {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
type Open = { kind: "new" | "ai" } | { kind: "edit" | "share" | "schedule"; item: ContentItem } | null;

export default function PostsPage() {
  const { tenant, reload } = useTenant();
  const [filter, setFilter] = useState(0);
  const [items, setItems] = useState<ContentItem[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const manage = can(tenant, "MANAGER");
  const approve = can(tenant, "APPROVER");
  const ai = tenant.modules.includes("CREATE");
  const base = `/v1/tenants/${tenant.id}`;

  const load = useCallback(async () => {
    try { setItems(await api<ContentItem[]>(`${base}/content`)); } catch (e) { setNotice({ kind: "error", text: errorText(e) }); setItems((i) => i ?? []); }
  }, [base]);
  useEffect(() => {
    load();
    api<Product[]>(`${base}/products`).then(setProducts).catch(() => {});
    api<SocialAccount[]>(`${base}/social-accounts`).then((a) => setAccounts(a.filter((x) => x.status === "CONNECTED"))).catch(() => {});
  }, [base, load]);

  const done = async (text: string) => { setOpen(null); setNotice({ kind: "success", text }); await Promise.all([load(), reload()]); };
  const act = async (fn: () => Promise<unknown>, text: string) => { try { await fn(); await done(text); } catch (e) { setNotice({ kind: "error", text: errorText(e) }); } };
  const approveItem = (i: ContentItem) => act(async () => {
    let status = i.status;
    if (status === "DRAFT" || status === "REJECTED") status = (await api<ContentItem>(`${base}/content/${i.id}/submit`, { method: "POST" })).status;
    if (status === "PENDING_APPROVAL") await api(`${base}/content/${i.id}/approve`, { method: "POST" });
  }, "Approved. Now share it or pick a time.");

  if (!items) return <Spinner />;
  const has = FILTERS[filter]!.has;
  const shown = has.length ? items.filter((i) => has.includes(i.status)) : items;
  const make = manage && (
    <div className="flex flex-wrap gap-2">
      <Button variant={ai ? "secondary" : "primary"} onClick={() => setOpen({ kind: "new" })}><LuPlus />Write my own</Button>
      {ai && <Button onClick={() => setOpen({ kind: "ai" })}><LuSparkles />Write posts for me</Button>}
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Posts" subtitle={accounts.length ? "Schedule them to go out by themselves, or share them from your phone." : "Make a post here, then share it straight into the apps on your phone."} action={items.length > 0 && make} />
      {notice && <Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Alert>}

      {items.length === 0 ? (
        <div className="glass grid justify-items-center gap-4 rounded-2xl px-6 py-12 text-center">
          <h2 className="text-xl font-semibold">{ai ? "Not sure what to post?" : "Make your first post"}</h2>
          <p className="max-w-md text-sm text-muted">{ai ? "Tell us what you want to sell or say. We'll write the words and hashtags, and add the photo from your shop if there is one." : "Add a photo and a few words."}</p>
          {make}
        </div>
      ) : (
        <>
          <div className="no-bar -mx-4 flex gap-1.5 overflow-x-auto px-4">
            {FILTERS.map((f, i) => {
              const n = f.has.length ? items.filter((x) => f.has.includes(x.status)).length : items.length;
              if (!n && i !== filter && i !== 0) return null;
              return <button key={f.label} aria-pressed={filter === i} onClick={() => setFilter(i)} className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm ${filter === i ? "border-brand-500 bg-brand-50 font-medium text-brand-700" : "border-line text-muted hover:text-ink"}`}>{f.label} {n}</button>;
            })}
          </div>
          {shown.length === 0 && <p className="py-8 text-center text-sm text-muted">Nothing here right now.</p>}
          <div className="grid gap-4 lg:grid-cols-2">
            {shown.map((i) => <Post key={i.id} item={i} manage={manage} approve={approve} canSchedule={accounts.length > 0} setOpen={setOpen} onApprove={() => approveItem(i)}
              onCancel={() => act(() => api(`${base}/content/${i.id}/cancel`, { method: "POST" }), "It won't go out now")}
              onReject={(reason) => act(() => api(`${base}/content/${i.id}/reject`, { body: { reason } }), "Sent back with your note")} />)}
          </div>
        </>
      )}

      {open?.kind === "new" && <Editor products={products} onClose={() => setOpen(null)} onSaved={done} />}
      {open?.kind === "edit" && <Editor item={open.item} products={products} onClose={() => setOpen(null)} onSaved={done} />}
      {open?.kind === "ai" && <WriteForMe products={products} connected={accounts.length > 0} onClose={() => setOpen(null)} onSaved={done} />}
      {open?.kind === "share" && <Share item={open.item} onClose={() => setOpen(null)} onPosted={() => act(() => api(`${base}/content/${open.item.id}/shared`, { method: "POST" }), "Nice! Marked as posted.")} canMark={approve} />}
      {open?.kind === "schedule" && <Schedule item={open.item} accounts={accounts} onClose={() => setOpen(null)} onSaved={done} />}
    </div>
  );
}

function Post({ item, manage, approve, canSchedule, setOpen, onApprove, onCancel, onReject }: {
  item: ContentItem; manage: boolean; approve: boolean; canSchedule: boolean; setOpen: (o: Open) => void; onApprove: () => void; onCancel: () => void; onReject: (reason: string) => void;
}) {
  const [more, setMore] = useState(false);
  const photo = item.mediaUrls[0];
  const toCheck = ["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(item.status);
  const posted = ["PUBLISHED", "PUBLISHING", "PARTIALLY_PUBLISHED"].includes(item.status);
  const mayApprove = item.status === "PENDING_APPROVAL" ? approve : manage && approve;
  const idea = item.reelScript?.replace(/^Media brief: /, "").replace(/\n\nMedia brief: /, "\n\nWhat to film: ");
  return (
    <article id={item.id} className="glass flex scroll-mt-24 flex-col rounded-2xl p-4">
      <div className="flex gap-4">
        {photo && !isVideo(photo) ? <img src={photo} alt="" className="h-28 w-28 shrink-0 rounded-xl object-cover" />
          : manage && !posted && <button onClick={() => setOpen({ kind: "edit", item })} className="grid h-28 w-28 shrink-0 place-items-center rounded-xl border border-dashed border-line text-xs text-muted hover:text-ink">{photo ? "Video" : "Add photo"}</button>}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{item.title}</h3><Badge tone={item.status}>{STATUS[item.status] ?? item.status}</Badge></div>
          <p className={`mt-1 whitespace-pre-line text-sm ${more ? "" : "line-clamp-4"}`}>{item.caption}</p>
          {more && item.hashtags.length > 0 && <p className="mt-2 text-sm text-brand-600">{tagsOf(item)}</p>}
          {more && idea && <p className="mt-3 whitespace-pre-line rounded-xl bg-canvas p-3 text-sm"><span className="block text-xs font-medium text-muted">{item.type === "REEL" ? "Video plan" : "Photo idea"}</span>{idea}</p>}
          <button className="mt-1 text-xs text-muted underline hover:text-ink" onClick={() => setMore(!more)}>{more ? "Show less" : "Show all"}</button>
          {item.rejectReason && <p className="mt-2 text-xs text-red-700">To change: {item.rejectReason}</p>}
        </div>
      </div>
      {item.publishJobs.length > 0 && (
        <ul className="mt-3 space-y-1.5 text-xs">
          {item.publishJobs.filter((j) => j.status !== "CANCELLED").map((j) => (
            <li key={j.id} className="flex items-center gap-2">
              <NetworkIcon id={j.socialAccount.platform} small /><span className="min-w-0 flex-1">{j.socialAccount.handle}{" "}
                <span className="text-muted">{j.status === "QUEUED" ? dateTime(j.scheduledAt) : j.status === "FAILED" ? `didn't send: ${j.error ?? "please try again"}` : j.status === "PUBLISHED" ? "posted" : "sending"}</span></span>
              {j.externalUrl && <a href={j.externalUrl} target="_blank" rel="noreferrer" className="text-brand-600 underline">See it</a>}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
        {toCheck && mayApprove && <Button size="sm" onClick={onApprove}>Approve</Button>}
        {item.status === "PENDING_APPROVAL" && approve && !manage && <Button size="sm" variant="secondary" onClick={() => { const r = prompt("What should change?"); if (r) onReject(r); }}>Ask for changes</Button>}
        {!toCheck && <Button size="sm" variant={posted || (canSchedule && item.status !== "SCHEDULED") ? "secondary" : "primary"} onClick={() => setOpen({ kind: "share", item })}><LuShare2 />Share</Button>}
        {manage && canSchedule && ["APPROVED", "SCHEDULED", "FAILED", "PARTIALLY_PUBLISHED"].includes(item.status) && <Button size="sm" variant={item.status === "APPROVED" ? "primary" : "secondary"} onClick={() => setOpen({ kind: "schedule", item })}><LuCalendarClock />{item.status === "SCHEDULED" ? "Change time" : "Post or schedule"}</Button>}
        {manage && item.status === "SCHEDULED" && <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
        {manage && !posted && <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: "edit", item })}>Edit</Button>}
      </div>
    </article>
  );
}

function Editor({ item, products, onClose, onSaved }: { item?: ContentItem; products: Product[]; onClose: () => void; onSaved: (text: string) => Promise<void> }) {
  const { tenant } = useTenant();
  const [photos, setPhotos] = useState(item?.mediaUrls ?? []);
  const [productId, setProductId] = useState(item?.productId ?? "");
  const [type, setType] = useState(item?.type ?? "POST");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pick = (id: string) => {
    const p = products.find((x) => x.id === id);
    setProductId(id);
    if (p?.imageUrls[0] && !photos.length) setPhotos([p.imageUrls[0]]);
  };
  return (
    <Modal title={item ? "Edit post" : "New post"} onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError("");
        const f = new FormData(e.currentTarget);
        const caption = String(f.get("caption")).trim();
        const link = String(f.get("video") ?? "").trim();
        const mediaUrls = link ? [link, ...photos.filter((u) => !isVideo(u))] : photos;
        const kind = type === "POST" || type === "CAROUSEL" ? (mediaUrls.length > 1 ? "CAROUSEL" : "POST") : type;
        const body = { title: item?.title ?? (caption.split("\n")[0]!.slice(0, 60) || "Post"), caption, hashtags: splitTags(f.get("hashtags")), mediaUrls, type: kind, productId: productId || null };
        try {
          const url = `/v1/tenants/${tenant.id}/content`;
          // The words were changed by hand, so use them everywhere instead of older versions for each network.
          await api(item ? `${url}/${item.id}` : url, { method: item ? "PATCH" : "POST", body: item && caption !== item.caption ? { ...body, variants: [] } : body });
          await onSaved(item ? "Changes saved" : "Post made. Approve it when you're happy.");
        } catch (err) { setError(errorText(err)); setBusy(false); }
      }}>
        <Photos tenantId={tenant.id} value={photos} onChange={setPhotos} />
        <Field label="What do you want to say?"><Textarea name="caption" required rows={6} defaultValue={item?.caption} placeholder="Fresh out of the oven…" /></Field>
        {products.length > 0 && <Field label="Is it about something you sell?" hint="We'll add a link that shows you which sales came from this post"><Select value={productId} onChange={(e) => pick(e.target.value)}><option value="">No</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>}
        <Field label="Hashtags"><Input name="hashtags" defaultValue={item?.hashtags.join(" ") ?? tenant.brand?.hashtags.join(" ")} placeholder="jollof londonfood" /></Field>
        <details className="text-sm" open={type !== "POST" && type !== "CAROUSEL"}>
          <summary className="cursor-pointer text-muted hover:text-ink">It&apos;s a story or a video</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Kind of post"><Select value={type} onChange={(e) => setType(e.target.value)}><option value="POST">Normal post</option><option value="STORY">Story</option><option value="REEL">Reel or Short</option><option value="VIDEO">Video</option></Select></Field>
            <Field label="Link to the video" hint="Uploading videos here is coming. For now, share the video from your phone."><Input name="video" type="url" defaultValue={item?.mediaUrls.find(isVideo) ?? ""} placeholder="https://" /></Field>
          </div>
        </details>
        {error && <Alert>{error}</Alert>}
        <Button disabled={busy}>{busy ? "Saving…" : item ? "Save changes" : "Make post"}</Button>
      </form>
    </Modal>
  );
}

const IDEAS = ["Show off something we sell", "This week's offer", "Behind the scenes", "Get more orders this weekend", "Introduce the business"];

function WriteForMe({ products, connected, onClose, onSaved }: { products: Product[]; connected: boolean; onClose: () => void; onSaved: (text: string) => Promise<void> }) {
  const { tenant } = useTenant();
  const auto = tenant.autopilotLevel === "AUTOPILOT" && connected;
  const [about, setAbout] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="What are the posts for?" onClose={onClose} intro={tenant.brand?.description ? undefined : <>They&apos;ll sound more like you once you <Link className="underline" href={`/clients/${tenant.id}/settings`}>describe your business</Link>.</>}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError("");
        const f = new FormData(e.currentTarget);
        const productId = String(f.get("productId") ?? "");
        try {
          const r = await api<{ items: ContentItem[] }>(`/v1/tenants/${tenant.id}/ai/generate`, { body: { goal: about.trim(), count: Number(f.get("count")), productIds: productId ? [productId] : undefined, autoSchedule: auto && f.get("auto") === "on" } });
          await onSaved(`${r.items.length} post${r.items.length === 1 ? " is" : "s are"} ready for you to check.`);
        } catch (err) { setError(errorText(err)); setBusy(false); }
      }}>
        <div className="flex flex-wrap gap-2">{IDEAS.map((i) => <button type="button" key={i} aria-pressed={about === i} onClick={() => setAbout(i)} className={`rounded-full border px-3 py-1.5 text-sm ${about === i ? "border-brand-500 bg-brand-50 text-brand-700" : "border-line text-muted hover:text-ink"}`}>{i}</button>)}</div>
        <Field label="Or say it your way"><Textarea required minLength={3} maxLength={500} rows={3} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="Taking Christmas orders until Friday, free delivery in Peckham" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="How many"><Select name="count" defaultValue="3">{[1, 2, 3, 5, 7].map((n) => <option key={n} value={n}>{n} post{n === 1 ? "" : "s"}</option>)}</Select></Field>
          {products.length > 0 && <Field label="About"><Select name="productId"><option value="">Anything we sell</option>{products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>}
        </div>
        {auto && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="auto" defaultChecked /> Send them out by themselves at good times</label>}
        {error && <Alert>{error}</Alert>}
        <Button disabled={busy}><LuSparkles />{busy ? "Writing… this can take a minute" : "Write them"}</Button>
      </form>
    </Modal>
  );
}

/** Uses the phone's own share menu, so the post opens in Instagram, TikTok or WhatsApp already signed in. */
function Share({ item, onClose, onPosted, canMark }: { item: ContentItem; onClose: () => void; onPosted: () => void; canMark: boolean }) {
  const { tenant } = useTenant();
  const [shop, setShop] = useState("");
  const product = tenant.modules.includes("SELL") ? item.product?.id : undefined;
  // A link of its own, so sales from this post are counted.
  useEffect(() => {
    if (product) api<{ url: string }>(`/v1/tenants/${tenant.id}/content/${item.id}/share-link`, { method: "POST" }).then((r) => setShop(r.url)).catch(() => setShop(`${shopUrl(tenant)}/p/${product}`));
  }, [tenant, item.id, product]);
  const text = [item.caption, shop && `Order here: ${shop}`, tagsOf(item)].filter(Boolean).join("\n\n");
  const photos = item.mediaUrls.filter((u) => !isVideo(u));
  const files = useRef<File[]>([]);
  const [ready, setReady] = useState(photos.length === 0);
  const [note, setNote] = useState("");
  const [canShare, setCanShare] = useState(false);

  // Fetched before the tap: phones only open the share menu straight after one.
  const list = photos.join("|");
  useEffect(() => {
    setCanShare(typeof navigator.share === "function");
    let live = true;
    Promise.all((list ? list.split("|") : []).map(async (u, i) => { const b = await (await fetch(u)).blob(); return new File([b], `post-${i + 1}.jpg`, { type: b.type || "image/jpeg" }); }))
      .then((f) => { if (live) files.current = f; }).catch(() => {}).finally(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, [list]);

  const copy = () => navigator.clipboard.writeText(text).then(() => setNote("Words copied. Paste them into your post."), () => setNote("Couldn't copy. Press and hold the words above to copy them."));
  const share = async () => {
    copy();
    const withPhotos = files.current.length > 0 && navigator.canShare?.({ files: files.current });
    try { await navigator.share(withPhotos ? { files: files.current, text } : { text }); } catch (e) { if ((e as Error).name !== "AbortError") setNote("Your phone couldn't open the share menu. Save the photo and copy the words instead."); }
  };

  return (
    <Modal title="Share this post" onClose={onClose}>
      <div className="space-y-4">
        {photos.length > 0 && <div className="no-bar flex gap-2 overflow-x-auto">{photos.map((u) => <img key={u} src={u} alt="" className="h-40 rounded-xl object-cover" />)}</div>}
        <p className="max-h-48 select-text overflow-y-auto whitespace-pre-line rounded-xl bg-canvas p-3 text-sm">{text}</p>
        {canShare ? (
          <>
            <Button className="w-full" disabled={!ready || Boolean(product && !shop)} onClick={share}><LuShare2 />{ready ? "Choose an app" : "Getting it ready…"}</Button>
            <p className="text-xs text-muted">Pick Instagram, TikTok, Facebook or WhatsApp. We copy the words too, because some apps only take the photo: just paste them in.</p>
          </>
        ) : <p className="text-sm text-muted">Open UniSocial on your phone to share straight into Instagram, TikTok or WhatsApp. On this device, save the photo and copy the words.</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={copy}>Copy the words</Button>
          {photos.length > 0 && <Button size="sm" variant="secondary" disabled={!ready || !files.current.length} onClick={() => files.current.forEach((f) => { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); })}>Save photo{photos.length === 1 ? "" : "s"}</Button>}
          <a className="inline-flex items-center rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-medium hover:bg-canvas" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
        </div>
        {note && <p role="status" className="text-sm text-brand-700">{note}</p>}
        {canMark && ["APPROVED", "FAILED"].includes(item.status) && <div className="border-t border-line pt-4"><Button variant="secondary" onClick={onPosted}>I&apos;ve posted it</Button></div>}
      </div>
    </Modal>
  );
}

function Schedule({ item, accounts, onClose, onSaved }: { item: ContentItem; accounts: SocialAccount[]; onClose: () => void; onSaved: (text: string) => Promise<void> }) {
  const { tenant } = useTenant();
  const [picked, setPicked] = useState<string[]>(accounts.map((a) => a.id));
  const [when, setWhen] = useState(inAnHour());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (scheduledAt?: string) => {
    setBusy(true); setError("");
    try { await api(`/v1/tenants/${tenant.id}/content/${item.id}/schedule`, { body: { accountIds: picked, scheduledAt } }); await onSaved(scheduledAt ? `It will go out on ${dateTime(scheduledAt)}.` : "It's on its way."); }
    catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <Modal title="Post or schedule" onClose={onClose}>
      <div className="space-y-4">
        <ul className="space-y-2">
          {accounts.map((a) => (
            <li key={a.id}><label className="flex cursor-pointer items-center gap-3 rounded-xl border border-line p-3 text-sm">
              <input type="checkbox" checked={picked.includes(a.id)} onChange={() => setPicked((s) => (s.includes(a.id) ? s.filter((x) => x !== a.id) : [...s, a.id]))} />
              <NetworkIcon id={a.platform} small />{a.handle}<span className="text-xs text-muted">{PLATFORM_LABEL[a.platform]}</span>
            </label></li>
          ))}
        </ul>
        {error && <Alert>{error}</Alert>}
        <Button className="w-full" disabled={busy || !picked.length} onClick={() => send()}>Post now</Button>
        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-4">
          <div className="min-w-44 flex-1"><Field label="Or pick a time"><Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field></div>
          <Button variant="secondary" disabled={busy || !picked.length || !when} onClick={() => send(new Date(when).toISOString())}>Schedule</Button>
        </div>
      </div>
    </Modal>
  );
}
