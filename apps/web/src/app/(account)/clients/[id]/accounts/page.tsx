"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { LuCheck, LuSmartphone } from "react-icons/lu";
import { isStaff, useMe } from "@/components/AppShell";
import { NETWORKS, NetworkIcon } from "@/components/Networks";
import { Qr } from "@/components/Qr";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Button, Card, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { needsPlan } from "@/lib/business";
import { dateTime } from "@/lib/format";
import type { SocialAccount } from "@/lib/types";
import { loadWhatsApp, openWhatsApp, type WhatsAppSetup } from "@/lib/whatsapp";

interface PlatformInfo { platform: string; label: string; configured: boolean }
interface ChatInfo { connections: { channel: string; handle: string | null; botEnabled: boolean; lastError: string | null }[]; whatsappSignup: WhatsAppSetup | null }

function ConnectInner() {
  const { tenant, reload } = useTenant();
  const staff = isStaff(useMe());
  const params = useSearchParams();
  const [accounts, setAccounts] = useState<SocialAccount[] | null>(null);
  const [ready, setReady] = useState<Set<string>>(new Set());
  const [chat, setChat] = useState<ChatInfo | null>(null);
  const [canPay, setCanPay] = useState(true);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(() => {
    const n = params.get("connected");
    if (params.get("error")) return { kind: "error", text: `That didn't connect: ${params.get("error")}` };
    return n ? { kind: "success", text: `Done! ${n === "1" ? "1 account is" : `${n} accounts are`} connected.` } : null;
  });
  const [busy, setBusy] = useState<string | null>(null);
  const manage = can(tenant, "MANAGER");
  const locked = needsPlan(tenant);
  const base = `/v1/tenants/${tenant.id}`;

  const load = useCallback(async () => {
    try {
      const [a, p, c, b] = await Promise.all([
        api<SocialAccount[]>(`${base}/social-accounts`), api<PlatformInfo[]>("/v1/platforms"),
        api<ChatInfo>(`${base}/chat/connections`), api<{ available: boolean }>(`${base}/billing`),
      ]);
      setAccounts(a); setReady(new Set(p.filter((x) => x.configured).map((x) => x.platform))); setChat(c); setCanPay(b.available);
      if (c.whatsappSignup) loadWhatsApp(c.whatsappSignup).catch(() => {});
    } catch (e) { setNotice({ kind: "error", text: errorText(e) }); }
  }, [base]);
  useEffect(() => { load(); }, [load]);

  const run = async (id: string, fn: () => Promise<string | void>) => {
    setBusy(id); setNotice(null);
    try { const ok = await fn(); if (ok) setNotice({ kind: "success", text: ok }); }
    catch (e) { setNotice({ kind: "error", text: errorText(e) }); } finally { setBusy(null); }
  };
  const connect = (platform: string) => run(platform, async () => {
    const { authorizationUrl } = await api<{ authorizationUrl: string }>(`${base}/social-accounts/connect`, { body: { platform, redirectTo: `${window.location.origin}/clients/${tenant.id}/accounts` } });
    window.location.href = authorizationUrl;
    await new Promise((r) => setTimeout(r, 8000)); // keep "Opening…" until the page changes
  });
  const disconnect = (a: SocialAccount) => {
    if (confirm(`Disconnect ${a.handle}? Posts scheduled for it won't go out.`)) run(a.id, async () => { await api(`${base}/social-accounts/${a.id}`, { method: "DELETE" }); await load(); return `${a.handle} is disconnected`; });
  };
  const connectWhatsApp = () => run("WHATSAPP", async () => {
    const setup = chat!.whatsappSignup!;
    await loadWhatsApp(setup);
    const result = await openWhatsApp(setup);
    if (!result) return;
    const { handle } = await api<{ handle: string }>(`${base}/chat/whatsapp-signup`, { body: result });
    await Promise.all([load(), reload()]);
    return `WhatsApp ${handle} is connected. The assistant will answer new messages.`;
  });

  if (!accounts || !chat) return notice ? <Alert>{notice.text}</Alert> : <Spinner />;
  const anyReady = NETWORKS.some((n) => ready.has(n.id));
  const wa = chat.connections.find((c) => c.channel === "WHATSAPP");
  const sells = tenant.modules.includes("SELL");

  return (
    <div className="space-y-5">
      <PageHeader title="Connect" subtitle="Tap, approve, done. You sign in with the network itself, so we never see your password." />
      {notice && <Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Alert>}

      {sells && <WhatsAppNumber />}

      <Card title="Let UniSocial post for you">
        {!anyReady ? (
          <p className="mb-4 text-sm text-muted">Automatic posting is opening soon. Until then, make your posts here and <Link href={`/clients/${tenant.id}/content`} className="font-medium text-brand-600 underline">share them from your phone</Link>, straight into the apps you already use.</p>
        ) : locked && (
          <p className="mb-4 text-sm text-muted">{canPay
            ? <>Choose a plan to connect. {tenant.trialUsed ? "" : "Your first 7 days are free, and you can cancel before you pay anything. "}<Link href={`/clients/${tenant.id}/billing`} className="font-medium text-brand-600 underline">See plans</Link></>
            : "Plans open soon. You'll be able to connect your accounts then."}</p>
        )}
        <ul className="grid gap-3 sm:grid-cols-2">
          {NETWORKS.map((n) => {
            const mine = accounts.filter((a) => n.covers.includes(a.platform));
            const open = ready.has(n.id);
            const broken = mine.some((a) => a.status !== "CONNECTED");
            return (
              <li key={n.id} className="rounded-2xl border border-line p-4">
                <div className="flex items-center gap-3">
                  <span className="flex -space-x-3">{n.covers.map((c) => <NetworkIcon key={c} id={c} />)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{n.name}</div>
                    <div className="text-xs text-muted">{mine.length ? `${mine.length} connected` : open ? n.text : "Opening soon"}</div>
                  </div>
                  {manage && open && !locked && (
                    <Button size="sm" variant={mine.length && !broken ? "secondary" : "primary"} disabled={busy !== null} onClick={() => connect(n.id)}>
                      {busy === n.id ? "Opening…" : broken ? "Reconnect" : mine.length ? "Add another" : "Connect"}
                    </Button>
                  )}
                </div>
                {mine.length > 0 && (
                  <ul className="mt-3 space-y-2 border-t border-line pt-3">
                    {mine.map((a) => (
                      <li key={a.id} className="flex items-center gap-2 text-sm">
                        <NetworkIcon id={a.platform} small />
                        <span className="min-w-0 flex-1 truncate">{a.displayName ?? a.handle}{a.status !== "CONNECTED" && <span className="ml-2 text-xs text-red-700">needs reconnecting</span>}</span>
                        {manage && <button className="text-xs text-muted underline hover:text-ink" onClick={() => disconnect(a)}>Disconnect</button>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        {anyReady && !accounts.some((a) => a.platform === "INSTAGRAM") && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-muted hover:text-ink">Instagram not showing after you connect?</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
              <li>In the Instagram app, open Settings and switch to a free professional account.</li>
              <li>Link it to your Facebook Page when Instagram offers to.</li>
              <li>Come back and tap Connect again.</li>
            </ol>
          </details>
        )}
      </Card>

      {manage && anyReady && !locked && <PhoneConnect />}

      {sells && (
        <Card title="Let the assistant answer WhatsApp messages">
          <div className="flex flex-wrap items-center gap-4">
            <NetworkIcon id="WHATSAPP" />
            <p className="min-w-52 flex-1 text-sm text-muted">
              {wa ? <><span className="font-medium text-ink">{wa.handle}</span> is connected. {wa.botEnabled ? "The assistant shows your menu and takes orders, and goes quiet when you reply yourself." : "The assistant is switched off."}</>
                : chat.whatsappSignup ? "Keep using WhatsApp Business on your phone as normal. The assistant takes orders when you're busy, and goes quiet when you reply." : "Opening soon. Your customers can already send you their orders on WhatsApp: just add your number above."}
              {wa?.lastError && <span className="mt-1 block text-red-700">The last message didn&apos;t send. Try connecting again.</span>}
            </p>
            {manage && !locked && chat.whatsappSignup && (!wa || wa.lastError) && <Button disabled={busy !== null} onClick={connectWhatsApp}>{busy === "WHATSAPP" ? "Finish in the pop-up…" : "Connect WhatsApp"}</Button>}
            {manage && wa && <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => run("BOT", async () => { await api(`${base}/chat/connections/WHATSAPP`, { method: "PATCH", body: { botEnabled: !wa.botEnabled } }); await load(); })}>{wa.botEnabled ? "Turn assistant off" : "Turn assistant on"}</Button>}
          </div>
        </Card>
      )}

      {staff && (
        <Card title="For the UniSocial team">
          <p className="text-sm text-muted">Customers don&apos;t see this. Not set up on the server yet: {[...NETWORKS.filter((n) => !ready.has(n.id)).map((n) => n.name), ...(chat.whatsappSignup ? [] : ["WhatsApp sign-up"])].join(", ") || "nothing, all ready"}.</p>
          {ready.has("SANDBOX") && <Button className="mt-3" size="sm" variant="secondary" onClick={() => connect("SANDBOX")}>Connect the practice network</Button>}
        </Card>
      )}
    </div>
  );
}

/** Works straight away: orders open in the owner's own WhatsApp, already written out. */
function WhatsAppNumber() {
  const { tenant, reload } = useTenant();
  const [value, setValue] = useState(tenant.whatsappNumber ? `+${tenant.whatsappNumber}` : "");
  const [state, setState] = useState<"idle" | "busy" | "saved">("idle");
  const [error, setError] = useState("");
  const owner = can(tenant, "OWNER");
  const changed = value.replace(/\D/g, "") !== (tenant.whatsappNumber ?? "");
  return (
    <Card title="Get orders on your WhatsApp">
      <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => {
        e.preventDefault(); setState("busy"); setError("");
        try {
          // A UK number typed the usual way, starting with 0
          const typed = value.trim();
          const full = /^0[1-9]/.test(typed.replace(/\s/g, "")) && tenant.timezone === "Europe/London" ? `44${typed.replace(/\D/g, "").slice(1)}` : typed;
          await api(`/v1/tenants/${tenant.id}`, { method: "PATCH", body: { whatsappNumber: full } });
          await reload(); setState("saved");
        } catch (err) { setError(errorText(err)); setState("idle"); }
      }}>
        <NetworkIcon id="WHATSAPP" />
        <div className="min-w-52 flex-1"><Field label="Your WhatsApp number"><Input type="tel" autoComplete="tel" required value={value} disabled={!owner} onChange={(e) => { setValue(e.target.value); setState("idle"); }} placeholder="07700 900123" /></Field></div>
        {owner && <Button disabled={state === "busy" || !changed}>{state === "busy" ? "Saving…" : !changed && tenant.whatsappNumber ? <><LuCheck /> Ready</> : "Save"}</Button>}
      </form>
      <p className="mt-3 text-xs text-muted">{error ? <span role="alert" className="text-red-700">{error}</span> : "Customers pick from your shop page and their order arrives in your normal WhatsApp, already written out. It works right away."}</p>
    </Card>
  );
}

/** Their accounts are signed in on their phone, so let them carry on there. */
function PhoneConnect() {
  const { tenant } = useTenant();
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true); setText("");
    try { setLink(await api(`/v1/tenants/${tenant.id}/connect-link`, { method: "POST" })); } catch (e) { setText(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Card title="Connect with your phone">
      <div className="flex flex-wrap items-center gap-5">
        {link ? <Qr text={link.url} label="Code to scan with your phone" /> : <span className="grid h-11 w-11 place-items-center rounded-full bg-canvas text-xl"><LuSmartphone aria-hidden="true" /></span>}
        <div className="min-w-52 flex-1 space-y-3 text-sm text-muted">
          <p>{link ? "Point your phone's camera at the code. Your phone is probably signed in to your accounts already, so you just tap to approve." : "Already signed in on your phone? Scan a code and approve there. No typing passwords here."}</p>
          {link && <p className="text-xs">Works until {dateTime(link.expiresAt)}. Anyone with this code can connect accounts here, so only share it with someone you trust.</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={link ? "secondary" : "primary"} disabled={busy} onClick={make}>{link ? "Make a new code" : "Show the code"}</Button>
            {link && <Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(link.url).then(() => setText("Link copied"), () => setText("Couldn't copy the link"))}>Copy as a link</Button>}
          </div>
          {text && <p role="status">{text}</p>}
        </div>
      </div>
    </Card>
  );
}

export default function AccountsPage() { return <Suspense fallback={<Spinner />}><ConnectInner /></Suspense>; }
