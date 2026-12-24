"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Field, Input, PageHeader, Textarea } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { CLERK } from "@/lib/clerk";

const PLANS = [
  { id: "STARTER", label: "Starter", desc: "Publish everywhere + reports" },
  { id: "GROWTH", label: "Growth", desc: "+ AI content + storefront & sales" },
  { id: "PRO", label: "Pro", desc: "+ autopilot growth & insights" },
  { id: "AGENCY", label: "Agency", desc: "Everything, for many brands" },
];
const LEVELS = [
  { id: "MANUAL", label: "Manual", desc: "Client makes content; we publish & report" },
  { id: "ASSISTED", label: "Assisted", desc: "We draft; client approves before posting" },
  { id: "AUTOPILOT", label: "Autopilot", desc: "We plan, create and post within brand rules" },
];
const list = (v: FormDataEntryValue | null) => String(v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const opt = (v: FormDataEntryValue | null) => (String(v ?? "").trim() || undefined);

export default function NewClientPage() {
  const router = useRouter();
  const [plan, setPlan] = useState("GROWTH");
  const [level, setLevel] = useState("ASSISTED");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ownerEmail = opt(f.get("ownerEmail"));
    setBusy(true);
    setError("");
    try {
      const t = await api<{ id: string }>("/v1/tenants", {
        body: {
          name: f.get("name"),
          industry: opt(f.get("industry")),
          country: opt(f.get("country"))?.toUpperCase(),
          currency: String(f.get("currency")).toUpperCase(),
          timezone: f.get("timezone"),
          plan, autopilotLevel: level,
          whatsappNumber: opt(f.get("whatsapp"))?.replace(/\D/g, ""),
          brand: {
            description: opt(f.get("description")),
            audience: opt(f.get("audience")),
            toneOfVoice: opt(f.get("tone")),
            keywords: list(f.get("keywords")),
            hashtags: list(f.get("hashtags")),
            bannedWords: list(f.get("banned")),
          },
          owner: ownerEmail ? { email: ownerEmail, name: f.get("ownerName"), password: opt(f.get("ownerPassword")) } : undefined,
        },
      });
      router.push(`/clients/${t.id}/accounts?welcome=1`);
    } catch (err) {
      setError(errorText(err));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setBusy(false);
    }
  }

  const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="Onboard a client" subtitle="Set up the brand once. Next you'll connect their social accounts." />
      {error && <Alert>{error}</Alert>}

      <Card title="1. Business">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name"><Input name="name" required minLength={2} placeholder="Adire Lagos Fashion" /></Field>
          <Field label="Industry"><Input name="industry" placeholder="Fashion, food, beauty…" /></Field>
          <Field label="Country (2 letters)"><Input name="country" maxLength={2} placeholder="NG" /></Field>
          <Field label="Currency"><Input name="currency" defaultValue="NGN" maxLength={3} required /></Field>
          <Field label="Timezone"><Input name="timezone" defaultValue={tz} required /></Field>
          <Field label="WhatsApp number" hint="International format, e.g. 2348012345678. Enables 'Chat to buy'."><Input name="whatsapp" inputMode="tel" /></Field>
        </div>
      </Card>

      <Card title="2. Plan & how hands-off">
        <div className="grid gap-3 sm:grid-cols-4">
          {PLANS.map((p) => (
            <button type="button" key={p.id} onClick={() => setPlan(p.id)} aria-pressed={plan === p.id}
              className={`rounded-lg border p-3 text-left text-sm ${plan === p.id ? "border-brand-500 bg-brand-50" : "border-line hover:bg-canvas"}`}>
              <div className="font-medium">{p.label}</div><div className="mt-1 text-xs text-muted">{p.desc}</div>
            </button>
          ))}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {LEVELS.map((l) => {
            const blocked = l.id === "AUTOPILOT" && plan === "STARTER";
            return (
              <button type="button" key={l.id} disabled={blocked} onClick={() => setLevel(l.id)} aria-pressed={level === l.id}
                className={`rounded-lg border p-3 text-left text-sm disabled:opacity-40 ${level === l.id ? "border-brand-500 bg-brand-50" : "border-line hover:bg-canvas"}`}>
                <div className="font-medium">{l.label}</div><div className="mt-1 text-xs text-muted">{blocked ? "Needs Growth plan or higher" : l.desc}</div>
              </button>
            );
          })}
        </div>
      </Card>

      <Card title="3. Brand voice (used by AI content)">
        <div className="grid gap-4">
          <Field label="What they sell / about"><Textarea name="description" rows={3} placeholder="Hand-dyed adire dresses and two-pieces, made in Lagos." /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Target audience"><Input name="audience" placeholder="Young professional women in Lagos & diaspora" /></Field>
            <Field label="Tone of voice"><Input name="tone" placeholder="warm, proud, playful" /></Field>
            <Field label="Keywords" hint="Comma separated"><Input name="keywords" /></Field>
            <Field label="Brand hashtags" hint="Comma separated"><Input name="hashtags" placeholder="#adirelagos" /></Field>
          </div>
          <Field label="Banned words" hint="Content containing these always needs human approval"><Input name="banned" placeholder="cheap, knockoff" /></Field>
        </div>
      </Card>

      <Card title="4. Client login (optional)">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Owner name"><Input name="ownerName" /></Field>
          <Field label="Owner email"><Input name="ownerEmail" type="email" /></Field>
          {CLERK ? <p className="self-center text-xs text-muted">They create their own login with this email address.</p> : <Field label="Temporary password"><Input name="ownerPassword" type="password" minLength={8} /></Field>}
        </div>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => router.back()}>Cancel</Button>
        <Button disabled={busy}>{busy ? "Creating…" : "Create client & connect socials →"}</Button>
      </div>
    </form>
  );
}
