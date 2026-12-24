"use client";
import { useCallback, useEffect, useState } from "react";
import { LuSparkles } from "react-icons/lu";
import { isStaff, useMe } from "@/components/AppShell";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Photos } from "@/components/Photos";
import { Alert, Button, Card, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { BUSINESS_TYPES } from "@/lib/business";
import { CLERK } from "@/lib/clerk";
import { dateTime } from "@/lib/format";

const MODULES = [
  { id: "PUBLISH", label: "Publish", desc: "Schedule & post everywhere" },
  { id: "CREATE", label: "Create", desc: "AI posts, reels & captions" },
  { id: "GROW", label: "Grow", desc: "Autopilot & insights" },
  { id: "SELL", label: "Sell", desc: "Store, payments, WhatsApp" },
  { id: "REPORT", label: "Report", desc: "Posts → traffic → sales" },
];
const PLAN_MODULES: Record<string, string[]> = {
  STARTER: ["PUBLISH", "REPORT", "CREATE"], GROWTH: ["PUBLISH", "REPORT", "CREATE", "SELL"],
  PRO: ["PUBLISH", "REPORT", "CREATE", "SELL", "GROW"], AGENCY: ["PUBLISH", "REPORT", "CREATE", "SELL", "GROW"],
};
const ROLE: Record<string, string> = { OWNER: "Owner", MANAGER: "Manager", APPROVER: "Can check posts", VIEWER: "Can look only" };
const zones = () => { try { return Intl.supportedValuesOf("timeZone"); } catch { return []; } };
const list = (v: FormDataEntryValue | null) => String(v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

interface Member { id: string; role: string; user: { id: string; email: string; name: string } }
interface AuditEntry { id: string; action: string; createdAt: string; user: { name: string } | null; data: unknown }

export default function SettingsPage() {
  const me = useMe();
  const { tenant, reload } = useTenant();
  const [members, setMembers] = useState<Member[]>([]);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);
  const [modules, setModules] = useState<string[]>(tenant.modules);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const staff = isStaff(me);
  const owner = can(tenant, "OWNER");
  const entitled = PLAN_MODULES[tenant.plan] ?? [];

  const loadSide = useCallback(async () => {
    setMembers(await api<Member[]>(`/v1/tenants/${tenant.id}/members`).catch(() => []));
    if (staff) setAuditLog(await api<AuditEntry[]>(`/v1/tenants/${tenant.id}/audit?limit=30`).catch(() => []));
  }, [tenant.id, staff]);
  useEffect(() => { loadSide(); }, [loadSide]);

  const run = async (fn: () => Promise<unknown>, ok: string, form?: HTMLFormElement) => {
    try { await fn(); await reload(); await loadSide(); form?.reset(); setNotice({ kind: "success", text: ok }); }
    catch (e) { setNotice({ kind: "error", text: errorText(e) }); }
  };

  const everyZone = [...new Set([tenant.timezone, ...zones()])];
  return (
    <div className="space-y-5">
      <PageHeader title="Settings" />
      {notice && <Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Alert>}

      <AboutCard run={run} />

      <Card title="The basics">
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run(() => api(`/v1/tenants/${tenant.id}`, { method: "PATCH", body: { name: f.get("name"), industry: f.get("industry") || null, timezone: f.get("timezone"), ...(staff ? {} : { autopilotLevel: f.get("autopilotLevel") }) } }), "Saved");
        }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Business name"><Input name="name" required minLength={2} defaultValue={tenant.name} disabled={!owner} /></Field>
            <Field label="What kind of business?"><Select name="industry" key={tenant.industry} defaultValue={tenant.industry ?? ""} disabled={!owner}><option value="">Choose one</option>{[...new Set([...BUSINESS_TYPES, ...(tenant.industry ? [tenant.industry] : [])])].map((t) => <option key={t}>{t}</option>)}</Select></Field>
            <Field label="Time zone"><Select name="timezone" defaultValue={tenant.timezone} disabled={!owner}>{everyZone.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}</Select></Field>
            {!staff && <Field label="Posts we write for you">
              <Select name="autopilotLevel" defaultValue={tenant.autopilotLevel} disabled={!owner}>
                <option value="ASSISTED">Wait for me to check them</option>
                <option value="MANUAL">Are ready to use straight away</option>
                <option value="AUTOPILOT" disabled={!entitled.includes("GROW")}>Go out by themselves{entitled.includes("GROW") ? "" : " (Pro plan)"}</option>
              </Select>
            </Field>}
          </div>
          {owner && <Button>Save</Button>}
        </form>
      </Card>

      <Card title="People">
        <ul className="mb-5 divide-y divide-line text-sm">
          {members.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0"><div className="font-medium">{m.user.name}{m.user.id === me.id && <span className="font-normal text-muted"> (you)</span>}</div><div className="truncate text-xs text-muted">{m.user.email}</div></div>
              <div className="flex shrink-0 items-center gap-2 text-xs text-muted">{ROLE[m.role] ?? m.role}
                {owner && m.user.id !== me.id && <Button size="sm" variant="ghost" onClick={() => { if (confirm(`Remove ${m.user.name}? They won't be able to open ${tenant.name} any more.`)) run(() => api(`/v1/tenants/${tenant.id}/members/${m.id}`, { method: "DELETE" }), "Removed"); }}>Remove</Button>}
              </div>
            </li>
          ))}
        </ul>
        {owner && (
          <details>
            <summary className="cursor-pointer text-sm font-medium text-brand-600">Add someone</summary>
            <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              run(() => api(`/v1/tenants/${tenant.id}/members`, { body: { name: f.get("name"), email: f.get("email"), role: f.get("role"), password: f.get("password") || undefined } }), `Added. Ask them to sign up at ${window.location.host} with ${f.get("email")}.`, form);
            }}>
              <Field label="Name"><Input name="name" required /></Field>
              <Field label="Email"><Input name="email" type="email" required /></Field>
              <Field label="What can they do?"><Select name="role" defaultValue="MANAGER"><option value="MANAGER">Run things day to day</option><option value="APPROVER">Check posts and reply to messages</option><option value="VIEWER">Look, but not change anything</option><option value="OWNER">Everything, including the plan</option></Select></Field>
              {!CLERK && <Field label="Temporary password" hint="Needed for new logins"><Input name="password" type="password" minLength={8} /></Field>}
              <div className="self-end"><Button>Add</Button></div>
            </form>
          </details>
        )}
      </Card>

      {staff && (<>
      <Card title="Plan & services (UniSocial team)">
        <form className="space-y-5" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const body: Record<string, unknown> = {
            autopilotLevel: f.get("autopilotLevel"), modules,
          };
          if (staff) { body.status = f.get("status"); if (tenant.billingStatus === null) body.plan = f.get("plan"); }
          run(() => api(`/v1/tenants/${tenant.id}`, { method: "PATCH", body }), "Settings saved");
        }}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Plan" hint={tenant.billingStatus ? "Changed under Plan & billing" : staff ? undefined : "Managed by your account team"}>
              <Select name="plan" key={tenant.plan} defaultValue={tenant.plan} disabled={!staff || tenant.billingStatus !== null} onChange={(e) => setModules((m) => m.filter((x) => (PLAN_MODULES[e.target.value] ?? []).includes(x)))}>
                {Object.keys(PLAN_MODULES).map((p) => <option key={p} value={p}>{p.toLowerCase()}</option>)}
              </Select>
            </Field>
            <Field label="Status"><Select name="status" defaultValue={tenant.status} disabled={!staff}>{["ONBOARDING", "ACTIVE", "PAUSED", "ARCHIVED"].map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}</Select></Field>
            <Field label="How hands-off">
              <Select name="autopilotLevel" defaultValue={tenant.autopilotLevel} disabled={!owner}>
                <option value="MANUAL">Manual – client creates, we publish</option>
                <option value="ASSISTED">Assisted – we draft, client approves</option>
                <option value="AUTOPILOT">Autopilot – we plan, create & post</option>
              </Select>
            </Field>
          </div>
          <div>
            <div className="mb-2 text-xs font-medium text-muted">Services switched on</div>
            <div className="grid gap-2 sm:grid-cols-5">
              {MODULES.map((m) => {
                const allowed = entitled.includes(m.id);
                const on = modules.includes(m.id);
                return (
                  <label key={m.id} className={`rounded-lg border p-3 text-sm ${on ? "border-brand-500 bg-brand-50" : "border-line"} ${allowed && owner ? "cursor-pointer" : "opacity-50"}`}>
                    <input type="checkbox" className="mr-2" checked={on} disabled={!allowed || !owner} onChange={() => setModules((s) => (on ? s.filter((x) => x !== m.id) : [...s, m.id]))} />
                    <span className="font-medium">{m.label}</span>
                    <div className="mt-1 text-xs text-muted">{allowed ? m.desc : "Not in this plan"}</div>
                  </label>
                );
              })}
            </div>
          </div>
          {owner && <Button>Save settings</Button>}
          {staff && ["NONE", "CANCELED"].includes(tenant.billingStatus ?? "") && (
            <Button type="button" variant="secondary" className="ml-2" onClick={() => {
              if (confirm(`Give ${tenant.name} free access? They won't be asked to pay online, and AI limits won't apply.`)) {
                run(() => api(`/v1/tenants/${tenant.id}`, { method: "PATCH", body: { complimentary: true } }), "They now have free access");
              }
            }}>Give free access</Button>
          )}
        </form>
      </Card>
        <Card title="Recent activity (UniSocial team)">
          <ul className="max-h-96 space-y-2 overflow-auto text-sm">
            {auditLog.map((a) => (
              <li key={a.id} className="flex justify-between gap-3">
                <span><span className="font-medium">{a.action}</span> <span className="text-muted">{a.user?.name ?? "system"}</span></span>
                <span className="shrink-0 text-xs text-muted">{dateTime(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </>)}
    </div>
  );
}

const COLOURS = ["#c2410c", "#b91c1c", "#be185d", "#7e22ce", "#1d4ed8", "#0f766e", "#15803d", "#1f2937"];

/** A sentence in, a whole profile out. Everything stays editable. */
function AboutCard({ run }: { run: (fn: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const { tenant } = useTenant();
  const b = tenant.brand;
  const manage = can(tenant, "MANAGER");
  const [v, setV] = useState({
    description: b?.description ?? "", audience: b?.audience ?? "", toneOfVoice: b?.toneOfVoice ?? "",
    keywords: b?.keywords.join(", ") ?? "", hashtags: b?.hashtags.join(", ") ?? "", bannedWords: b?.bannedWords.join(", ") ?? "",
  });
  const [logo, setLogo] = useState(b?.logoUrl ? [b.logoUrl] : []);
  const [colour, setColour] = useState(b?.primaryColor ?? "");
  const [more, setMore] = useState(Boolean(b?.audience || b?.toneOfVoice));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));

  async function fill() {
    setBusy(true); setError("");
    try {
      const s = await api<{ description: string; audience: string; toneOfVoice: string; keywords: string[]; hashtags: string[] }>(`/v1/tenants/${tenant.id}/ai/brand`, { body: { about: v.description } });
      setV((x) => ({ ...x, description: s.description, audience: s.audience, toneOfVoice: s.toneOfVoice, keywords: s.keywords.join(", "), hashtags: s.hashtags.join(", ") }));
      setMore(true);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  return (
    <Card title="About your business">
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        run(() => api(`/v1/tenants/${tenant.id}/brand`, { method: "PUT", body: {
          description: v.description, audience: v.audience, toneOfVoice: v.toneOfVoice, primaryColor: colour || undefined, logoUrl: logo[0] ?? null,
          keywords: list(v.keywords), hashtags: list(v.hashtags), bannedWords: list(v.bannedWords),
        } }), "Saved. New posts will use this.");
      }}>
        <fieldset disabled={!manage} className="space-y-4">
          <Field label="What do you do, and who for?"><Textarea rows={3} maxLength={2000} value={v.description} onChange={set("description")} placeholder="We cook Nigerian party food in south London for weddings, birthdays and offices." /></Field>
          {manage && <Button type="button" variant="secondary" size="sm" disabled={busy || v.description.trim().length < 10} onClick={fill}><LuSparkles />{busy ? "Working on it…" : "Fill in the rest for me"}</Button>}
          {error && <Alert>{error}</Alert>}
          {more ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Who buys from you"><Input value={v.audience} onChange={set("audience")} /></Field>
              <Field label="How you like to sound"><Input value={v.toneOfVoice} onChange={set("toneOfVoice")} placeholder="Warm, playful, proud" /></Field>
              <Field label="Words to use"><Input value={v.keywords} onChange={set("keywords")} /></Field>
              <Field label="Your hashtags"><Input value={v.hashtags} onChange={set("hashtags")} /></Field>
              <Field label="Words to never use"><Input value={v.bannedWords} onChange={set("bannedWords")} /></Field>
            </div>
          ) : <button type="button" className="text-sm text-muted underline hover:text-ink" onClick={() => setMore(true)}>I&apos;ll fill in the details myself</button>}
          <div className="flex flex-wrap gap-8">
            <div><div className="mb-1.5 text-xs font-medium text-muted">Logo</div><Photos tenantId={tenant.id} value={logo} onChange={setLogo} max={1} label="Add logo" /></div>
            <div>
              <div className="mb-1.5 text-xs font-medium text-muted">Colour of your shop page</div>
              <div className="flex flex-wrap items-center gap-2">
                {COLOURS.map((c) => <button type="button" key={c} aria-label={`Colour ${c}`} aria-pressed={colour === c} onClick={() => setColour(c)} style={{ background: c }} className={`h-9 w-9 rounded-full border-2 ${colour === c ? "border-white" : "border-white/20"}`} />)}
                <input type="color" aria-label="Another colour" value={/^#[0-9a-f]{6}$/i.test(colour) ? colour : "#257de0"} onChange={(e) => setColour(e.target.value)} className="h-9 w-12 cursor-pointer rounded-lg border border-line bg-transparent" />
              </div>
            </div>
          </div>
        </fieldset>
        {manage && <Button disabled={busy}>Save</Button>}
      </form>
    </Card>
  );
}
