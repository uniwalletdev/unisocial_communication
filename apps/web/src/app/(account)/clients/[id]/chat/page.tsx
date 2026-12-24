"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { isStaff, useMe } from "@/components/AppShell";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Badge, Button, Card, Empty, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";

type Choice = { id: string; title: string; description?: string };
type Reply = { text: string; choices?: Choice[] };
type Channel = "WHATSAPP" | "INSTAGRAM";
type Connection = { id: string; channel: Channel; externalId: string; handle: string | null; botEnabled: boolean; lastError: string | null };
type ConnInfo = { connections: Connection[]; webhook: { url: string; verifyTokenSet: boolean; verifyToken: string | null; appSecretSet: boolean }; links: { whatsapp: string | null; instagram: string | null } };
type Message = { id: string; author: "CUSTOMER" | "BOT" | "STAFF"; text: string; choices: Choice[] | null; createdAt: string };
type ConvSummary = { id: string; channel: Channel; customerName: string | null; customerPhone: string | null; unread: number; botPaused: boolean; lastMessageAt: string; lastMessage: Message | null };
type Thread = ConvSummary & { messages: Message[]; orders: Array<{ id: string; ref: string; amountMinor: number; currency: string; stage: string }> };

const channelName = (c: Channel) => (c === "WHATSAPP" ? "WhatsApp" : "Instagram");
const time = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** *bold* the way WhatsApp shows it. */
function Rich({ text }: { text: string }) {
  return <>{text.split(/(\*[^*\n]+\*)/g).map((part, i) => (/^\*[^*\n]+\*$/.test(part) ? <strong key={i}>{part.slice(1, -1)}</strong> : <span key={i}>{part}</span>))}</>;
}

function Bubble({ who, children }: { who: "me" | "them" | "staff"; children: React.ReactNode }) {
  const side = who === "them" ? "justify-start" : "justify-end";
  const tone = who === "them" ? "bg-white" : who === "staff" ? "bg-brand-50" : "bg-emerald-50";
  return (
    <div className={`flex ${side}`}>
      <div className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm shadow-sm ${tone}`}>{children}</div>
    </div>
  );
}

// ───────────── Try the chat ─────────────
function TryChat({ tenantId, channel, setChannel }: { tenantId: string; channel: Channel; setChannel: (c: Channel) => void }) {
  const [session, setSession] = useState<string>();
  const [log, setLog] = useState<Array<{ who: "me" | "bot"; text: string; choices?: Choice[] }>>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [log]);

  const send = async (input: { text?: string; choiceId?: string; choiceTitle?: string }) => {
    setBusy(true); setError("");
    setLog((l) => [...l, { who: "me", text: input.choiceTitle ?? input.text ?? "" }]);
    try {
      const r = await api<{ session: string; replies: Reply[]; orderRef: string | null }>(`/v1/tenants/${tenantId}/chat/try`, { body: { session, channel, ...input } });
      setSession(r.session);
      setLog((l) => [...l, ...r.replies.map((x) => ({ who: "bot" as const, text: x.text, choices: x.choices }))]);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const restart = (c: Channel = channel) => { setSession(undefined); setLog([]); setChannel(c); };
  const lastChoices = [...log].reverse().find((m) => m.who === "bot")?.choices ?? [];

  return (
    <Card title="Try the chat" action={
      <div className="flex gap-1">
        {(["WHATSAPP", "INSTAGRAM"] as Channel[]).map((c) => (
          <Button key={c} size="sm" variant={c === channel ? "primary" : "secondary"} onClick={() => restart(c)}>{channelName(c)}</Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => restart()}>Start again</Button>
      </div>
    }>
      <p className="mb-3 text-xs text-muted">
        This is exactly what customers get in {channelName(channel)}. Orders you place here show up on your Orders page, so cancel them there when you&apos;ve finished trying it.
        {channel === "INSTAGRAM" && " On Instagram the assistant also asks for a phone number, because Instagram doesn't share it."}
      </p>
      <div className="h-[460px] space-y-2 overflow-y-auto rounded-lg bg-canvas p-3">
        {log.length === 0 && <p className="pt-16 text-center text-sm text-muted">Say <b>Hi</b> to start, like a customer would.</p>}
        {log.map((m, i) => (
          <Bubble key={i} who={m.who === "me" ? "me" : "them"}>
            <Rich text={m.text} />
            {m.choices && m.choices.some((c) => c.description) && (
              <ul className="mt-2 space-y-0.5 border-t border-black/5 pt-2 text-xs text-muted">
                {m.choices.map((c) => <li key={c.id}><b className="text-ink">{c.title}</b>{c.description ? ` · ${c.description}` : ""}</li>)}
              </ul>
            )}
          </Bubble>
        ))}
        <div ref={end} />
      </div>
      {lastChoices.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {lastChoices.map((c) => (
            <button key={c.id} disabled={busy} onClick={() => send({ choiceId: c.id, choiceTitle: c.title })}
              className="rounded-full border border-brand-500 bg-white px-3 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50">
              {c.title}
            </button>
          ))}
        </div>
      )}
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { send({ text: text.trim() }); setText(""); } }}>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…" disabled={busy} />
        <Button disabled={busy || !text.trim()}>Send</Button>
      </form>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </Card>
  );
}

// ───────────── Inbox ─────────────
function Inbox({ tenantId, canReply }: { tenantId: string; canReply: boolean }) {
  const [list, setList] = useState<ConvSummary[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try { setList(await api(`/v1/tenants/${tenantId}/chat/conversations`)); } catch (e) { setError(errorText(e)); }
  }, [tenantId]);
  const loadThread = useCallback(async (id: string) => {
    try { setThread(await api(`/v1/tenants/${tenantId}/chat/conversations/${id}`)); } catch (e) { setError(errorText(e)); }
  }, [tenantId]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (!open) return; loadThread(open); const t = setInterval(() => loadThread(open), 10000); return () => clearInterval(t); }, [open, loadThread]);

  const reply = async () => {
    if (!thread || !text.trim()) return;
    try { await api(`/v1/tenants/${tenantId}/chat/conversations/${thread.id}/messages`, { body: { text: text.trim() } }); setText(""); loadThread(thread.id); load(); }
    catch (e) { setError(errorText(e)); }
  };
  const toggleBot = async () => {
    if (!thread) return;
    await api(`/v1/tenants/${tenantId}/chat/conversations/${thread.id}/bot`, { body: { paused: !thread.botPaused } }).catch((e) => setError(errorText(e)));
    loadThread(thread.id); load();
  };

  if (!list) return <Spinner />;
  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <Card title={`Chats (${list.length})`}>
        {list.length === 0 ? <Empty title="No chats yet">When customers message the connected WhatsApp or Instagram, they appear here.</Empty> : (
          <ul className="-m-2 divide-y divide-line">
            {list.map((c) => (
              <li key={c.id}>
                <button onClick={() => setOpen(c.id)} className={`w-full rounded-lg p-2 text-left hover:bg-canvas ${open === c.id ? "bg-canvas" : ""}`}>
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{c.customerName ?? c.customerPhone ?? "Customer"}</span>
                    <Badge>{channelName(c.channel)}</Badge>
                    {c.unread > 0 && <span className="ml-auto rounded-full bg-brand-500 px-1.5 text-[10px] font-semibold text-night">{c.unread}</span>}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">{c.lastMessage?.text.replace(/\*/g, "") ?? ""}</p>
                  <p className="text-[10px] text-muted">{time(c.lastMessageAt)}{c.botPaused ? " · you're handling this" : ""}</p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={thread ? `${thread.customerName ?? "Customer"}${thread.customerPhone ? ` · ${thread.customerPhone}` : ""}` : "Conversation"} action={thread && canReply && (
        <Button size="sm" variant="secondary" onClick={toggleBot}>{thread.botPaused ? "Let the assistant answer again" : "I'll handle this chat"}</Button>
      )}>
        {!thread ? <p className="text-sm text-muted">Pick a chat on the left.</p> : (
          <>
            {thread.orders.length > 0 && (
              <p className="mb-2 text-xs text-muted">Orders from this chat: {thread.orders.map((o) => `${o.ref} (${(o.amountMinor / 100).toFixed(2)} ${o.currency}, ${o.stage.toLowerCase().replace("_", " ")})`).join(" · ")}</p>
            )}
            <p className="mb-2 text-xs text-muted">{thread.botPaused ? "The assistant is quiet in this chat while you handle it." : "The assistant is answering this chat. Replying yourself pauses it for 12 hours."}</p>
            <div className="h-[420px] space-y-2 overflow-y-auto rounded-lg bg-canvas p-3">
              {thread.messages.map((m) => (
                <Bubble key={m.id} who={m.author === "CUSTOMER" ? "them" : m.author === "STAFF" ? "staff" : "me"}>
                  <Rich text={m.text} />
                  {m.choices && m.choices.length > 0 && <p className="mt-1 text-[11px] text-muted">Buttons: {m.choices.map((c) => c.title).join(" · ")}</p>}
                  <p className="mt-1 text-right text-[10px] text-muted">{m.author === "BOT" ? "Assistant · " : m.author === "STAFF" ? "You · " : ""}{time(m.createdAt)}</p>
                </Bubble>
              ))}
            </div>
            {canReply && (
              <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); reply(); }}>
                <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Reply on ${channelName(thread.channel)}…`} />
                <Button disabled={!text.trim()}>Send</Button>
              </form>
            )}
          </>
        )}
        {error && <div className="mt-2"><Alert onClose={() => setError("")}>{error}</Alert></div>}
      </Card>
    </div>
  );
}

// ───────────── Connect ─────────────
function ConnectForm({ tenantId, channel, existing, onSaved }: { tenantId: string; channel: Channel; existing?: Connection; onSaved: () => void }) {
  const [externalId, setExternalId] = useState(existing?.externalId ?? "");
  const [handle, setHandle] = useState(existing?.handle ?? "");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const wa = channel === "WHATSAPP";

  const save = async (patch: Record<string, unknown> = {}) => {
    setBusy(true); setMsg(null);
    try {
      await api(`/v1/tenants/${tenantId}/chat/connections/${channel}`, { method: "PUT", body: { externalId, handle: handle || null, ...(token ? { accessToken: token } : {}), ...patch } });
      setToken(""); setMsg({ kind: "success", text: "Saved" }); onSaved();
    } catch (e) { setMsg({ kind: "error", text: errorText(e) }); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!confirm(`Disconnect ${channelName(channel)}? Customers' messages will no longer be answered here.`)) return;
    await api(`/v1/tenants/${tenantId}/chat/connections/${channel}`, { method: "DELETE" });
    onSaved();
  };

  return (
    <Card title={`${channelName(channel)}${existing ? " – connected" : ""}`} action={existing && <Badge>{existing.botEnabled ? "assistant on" : "assistant off"}</Badge>}>
      <div className="space-y-3">
        {existing?.lastError && <Alert>Last send failed: {existing.lastError}</Alert>}
        <Field label={wa ? "Phone number ID" : "Instagram account ID"} hint={wa ? "Meta → WhatsApp → API Setup → Phone number ID (not the phone number itself)" : "Meta app → Instagram → API setup with Instagram login → the account's ID"}>
          <Input value={externalId} onChange={(e) => setExternalId(e.target.value.trim())} placeholder={wa ? "e.g. 109876543210123" : "e.g. 17841400000000000"} />
        </Field>
        <Field label={wa ? "WhatsApp number customers message" : "Instagram username"} hint="Used to make the links you put in the bio and posts">
          <Input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder={wa ? "+44 7700 900123" : "@yourkitchen"} />
        </Field>
        <Field label={existing ? "New access token (leave blank to keep the saved one)" : "Access token"} hint={wa ? "A permanent System User token with whatsapp_business_messaging permission" : "The long-lived Instagram token from the app's API setup (instagram_business_manage_messages)"}>
          <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Stored encrypted – never shown again" />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !externalId || (!existing && !token)} onClick={() => save()}>{existing ? "Save" : "Connect"}</Button>
          {existing && <Button variant="secondary" disabled={busy} onClick={() => save({ botEnabled: !existing.botEnabled })}>{existing.botEnabled ? "Turn assistant off" : "Turn assistant on"}</Button>}
          {existing && <Button variant="danger" onClick={remove}>Disconnect</Button>}
        </div>
        {msg && <Alert kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      </div>
    </Card>
  );
}

function Connect({ tenantId, canEdit }: { tenantId: string; canEdit: boolean }) {
  const [info, setInfo] = useState<ConnInfo | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<ConnInfo>(`/v1/tenants/${tenantId}/chat/connections`).then(setInfo).catch((e) => setError(errorText(e))), [tenantId]);
  useEffect(() => { load(); }, [load]);
  if (error) return <Alert>{error}</Alert>;
  if (!info) return <Spinner />;
  const by = (c: Channel) => info.connections.find((x) => x.channel === c);
  return (
    <div className="space-y-4">
      <Card title="Links for customers">
        <p className="mb-2 text-sm text-muted">Put these in the Instagram bio, story link stickers, posts and the WhatsApp status. Tapping one opens the chat and the assistant takes the order. No website needed.</p>
        <ul className="space-y-1 text-sm">
          <li>WhatsApp: {info.links.whatsapp ? <a className="text-brand-600 underline" href={info.links.whatsapp} target="_blank" rel="noreferrer">{info.links.whatsapp}</a> : <span className="text-muted">add the WhatsApp number below</span>}</li>
          <li>Instagram DM: {info.links.instagram ? <a className="text-brand-600 underline" href={info.links.instagram} target="_blank" rel="noreferrer">{info.links.instagram}</a> : <span className="text-muted">add the Instagram username below</span>}</li>
        </ul>
      </Card>
      <Card title="Meta webhook (set once, in the Meta developer app)">
        <ul className="space-y-1 text-sm">
          <li>Callback URL: <code className="rounded bg-canvas px-1">{info.webhook.url}</code></li>
          <li>Verify token: {info.webhook.verifyToken ? <code className="rounded bg-canvas px-1">{info.webhook.verifyToken}</code> : info.webhook.verifyTokenSet ? "set on the API server (ask a manager)" : <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-800">not set on the API yet</span>}</li>
          <li>App secret: {info.webhook.appSecretSet ? "set ✓" : <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-800">META_APP_SECRET not set on the API yet</span>}</li>
          <li className="text-muted">Subscribe to: WhatsApp → <b>messages</b>; Instagram → <b>messages</b> and <b>messaging_postbacks</b>.</li>
        </ul>
      </Card>
      {canEdit ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <ConnectForm tenantId={tenantId} channel="WHATSAPP" existing={by("WHATSAPP")} onSaved={load} />
          <ConnectForm tenantId={tenantId} channel="INSTAGRAM" existing={by("INSTAGRAM")} onSaved={load} />
        </div>
      ) : <Alert kind="info">Ask a manager to connect WhatsApp and Instagram.</Alert>}
    </div>
  );
}

export default function ChatPage() {
  const { tenant } = useTenant();
  const staff = isStaff(useMe());
  const [connected, setConnected] = useState<boolean | null>(null);
  const [tab, setTab] = useState<"inbox" | "try" | "setup">("inbox");
  const [channel, setChannel] = useState<Channel>("WHATSAPP");
  useEffect(() => { api<ConnInfo>(`/v1/tenants/${tenant.id}/chat/connections`).then((i) => { setConnected(i.connections.length > 0); if (!i.connections.length) setTab("try"); }).catch(() => setConnected(false)); }, [tenant.id]);
  if (connected === null) return <Spinner />;
  const tabs = [["inbox", "Inbox"], ["try", "Try it as a customer"], ...(staff ? [["setup", "Technical setup"]] : [])] as [typeof tab, string][];
  return (
    <div>
      <PageHeader title="Messages" subtitle="An assistant that shows your menu, answers with prices and takes the order. It steps back whenever you reply." />
      {!connected && (
        <div className="mb-4"><Alert kind="info">Your customers aren&apos;t talking to the assistant yet. Try it below, then <Link className="font-medium underline" href={`/clients/${tenant.id}/accounts`}>see what you can connect</Link>.</Alert></div>
      )}
      <div className="mb-4 flex flex-wrap gap-1.5">
        {tabs.map(([k, label]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)} className={`rounded-full border px-4 py-2 text-sm ${tab === k ? "border-brand-500 bg-brand-50 font-medium text-brand-700" : "border-line text-muted hover:text-ink"}`}>{label}</button>)}
      </div>
      {tab === "try" && <TryChat tenantId={tenant.id} channel={channel} setChannel={setChannel} />}
      {tab === "inbox" && <Inbox tenantId={tenant.id} canReply={can(tenant, "APPROVER")} />}
      {tab === "setup" && staff && <Connect tenantId={tenant.id} canEdit={can(tenant, "MANAGER")} />}
    </div>
  );
}
