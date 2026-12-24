"use client";
import { useCallback, useEffect, useState } from "react";
import { isStaff, useMe } from "@/components/AppShell";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Button, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { api, errorText } from "@/lib/api";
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
  const manage = can(tenant, "MANAGER");
  const entitled = PLAN_MODULES[tenant.plan] ?? [];

  const loadSide = useCallback(async () => {
    setMembers(await api<Member[]>(`/v1/tenants/${tenant.id}/members`).catch(() => []));
    if (manage) setAuditLog(await api<AuditEntry[]>(`/v1/tenants/${tenant.id}/audit?limit=30`).catch(() => []));
  }, [tenant.id, manage]);
  useEffect(() => { loadSide(); }, [loadSide]);

  const run = async (fn: () => Promise<unknown>, ok: string, form?: HTMLFormElement) => {
    try { await fn(); await reload(); await loadSide(); form?.reset(); setNotice({ kind: "success", text: ok }); }
    catch (e) { setNotice({ kind: "error", text: errorText(e) }); }
  };
  const b = tenant.brand;

  return (
    <div className="space-y-6">
      {notice && <Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Alert>}

      <Card title="Plan & services">
        <form className="space-y-5" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const body: Record<string, unknown> = {
            name: f.get("name"), autopilotLevel: f.get("autopilotLevel"), modules,
            whatsappNumber: String(f.get("whatsapp") || "").replace(/\D/g, "") || null, timezone: f.get("timezone"),
          };
          if (staff) { body.status = f.get("status"); if (tenant.billingStatus === null) body.plan = f.get("plan"); }
          run(() => api(`/v1/tenants/${tenant.id}`, { method: "PATCH", body }), "Settings saved");
        }}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Business name"><Input name="name" defaultValue={tenant.name} disabled={!owner} /></Field>
            <Field label="WhatsApp number" hint="With country code, e.g. +44 7700 900123"><Input name="whatsapp" defaultValue={tenant.whatsappNumber ?? ""} disabled={!owner} /></Field>
            <Field label="Timezone"><Input name="timezone" defaultValue={tenant.timezone} disabled={!owner} /></Field>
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

      <Card title="Brand voice">
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run(() => api(`/v1/tenants/${tenant.id}/brand`, {
            method: "PUT",
            body: {
              description: f.get("description") || undefined, audience: f.get("audience") || undefined, toneOfVoice: f.get("tone") || undefined,
              primaryColor: f.get("color") || undefined, logoUrl: f.get("logo") || undefined,
              keywords: list(f.get("keywords")), hashtags: list(f.get("hashtags")), bannedWords: list(f.get("banned")),
            },
          }), "Brand saved");
        }}>
          <Field label="About the business"><Textarea name="description" rows={3} defaultValue={b?.description ?? ""} disabled={!manage} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Audience"><Input name="audience" defaultValue={b?.audience ?? ""} disabled={!manage} /></Field>
            <Field label="Tone of voice"><Input name="tone" defaultValue={b?.toneOfVoice ?? ""} disabled={!manage} /></Field>
            <Field label="Keywords"><Input name="keywords" defaultValue={b?.keywords.join(", ") ?? ""} disabled={!manage} /></Field>
            <Field label="Brand hashtags"><Input name="hashtags" defaultValue={b?.hashtags.join(", ") ?? ""} disabled={!manage} /></Field>
            <Field label="Banned words" hint="Always forces human approval"><Input name="banned" defaultValue={b?.bannedWords.join(", ") ?? ""} disabled={!manage} /></Field>
            <Field label="Store colour (hex)"><Input name="color" defaultValue={b?.primaryColor ?? ""} placeholder="#257de0" disabled={!manage} /></Field>
            <Field label="Logo URL"><Input name="logo" type="url" defaultValue={b?.logoUrl ?? ""} disabled={!manage} /></Field>
          </div>
          {manage && <Button>Save brand</Button>}
        </form>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Client team">
          <ul className="mb-4 divide-y divide-line text-sm">
            {members.length === 0 && <li className="py-2 text-muted">No client logins yet.</li>}
            {members.map((m) => (
              <li key={m.id} className="flex items-center justify-between py-2">
                <div><div className="font-medium">{m.user.name}</div><div className="text-xs text-muted">{m.user.email}</div></div>
                <div className="flex items-center gap-2 text-xs">{m.role.toLowerCase()}
                  {owner && <Button size="sm" variant="ghost" onClick={() => run(() => api(`/v1/tenants/${tenant.id}/members/${m.id}`, { method: "DELETE" }), "Removed")}>Remove</Button>}
                </div>
              </li>
            ))}
          </ul>
          {owner && (
            <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              run(() => api(`/v1/tenants/${tenant.id}/members`, { body: { name: f.get("name"), email: f.get("email"), role: f.get("role"), password: f.get("password") || undefined } }), "Team member added", form);
            }}>
              <Field label="Name"><Input name="name" required /></Field>
              <Field label="Email"><Input name="email" type="email" required /></Field>
              <Field label="Role"><Select name="role" defaultValue="APPROVER"><option value="OWNER">Owner</option><option value="APPROVER">Approver</option><option value="VIEWER">Viewer</option></Select></Field>
              {CLERK ? <p className="self-center text-xs text-muted">They sign up at UniSocial with this email address to get access.</p> : <Field label="Temporary password" hint="Needed for new logins"><Input name="password" type="password" minLength={8} /></Field>}
              <div><Button size="sm">Add member</Button></div>
            </form>
          )}
        </Card>

        {manage && (
          <Card title="Recent activity">
            <ul className="max-h-96 space-y-2 overflow-auto text-sm">
              {auditLog.map((a) => (
                <li key={a.id} className="flex justify-between gap-3">
                  <span><span className="font-medium">{a.action}</span> <span className="text-muted">{a.user?.name ?? "system"}</span></span>
                  <span className="shrink-0 text-xs text-muted">{dateTime(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}
