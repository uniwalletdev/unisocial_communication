"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { INVITE_KEY } from "@/components/ClerkForms";
import { AuthCard } from "@/components/Public";
import { Alert, Button, Field, Input, Select, Spinner } from "@/components/ui";
import { api, auth, errorText } from "@/lib/api";
import { BUSINESS_TYPES } from "@/lib/business";
import { COMPANY } from "@/lib/company";
import { CURRENCIES } from "@/lib/format";
import type { Me } from "@/lib/types";

function Welcome() {
  const router = useRouter();
  const fromUrl = useSearchParams().get("invite");
  const [invite, setInvite] = useState<string | undefined>();
  const [state, setState] = useState<"loading" | "form" | "closed">("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (!(await auth.token())) return router.replace("/login");
      let saved: string | null = null;
      try { saved = sessionStorage.getItem(INVITE_KEY); } catch { /* not available */ }
      const code = fromUrl ?? saved ?? undefined;
      setInvite(code);
      try {
        const me = await api<Me>("/v1/auth/me");
        if (me.platformRole !== "NONE" || me.memberships.length) return router.replace("/clients");
        const s = await api<{ allowed: boolean }>(`/v1/auth/signup${code ? `?invite=${encodeURIComponent(code)}` : ""}`, { public: true });
        setState(s.allowed ? "form" : "closed");
      } catch (e) { setError(errorText(e)); setState("closed"); }
    })();
  }, [fromUrl, router]);

  if (state === "loading") return <AuthCard title="Getting things ready"><Spinner /></AuthCard>;
  if (state === "closed") {
    return (
      <AuthCard title={error ? "Something went wrong" : "You're signed in, but you need an invite"}
        intro={error ? undefined : "UniSocial is starting with a small group of businesses. Open your invite link while signed in, or ask us for one."}>
        {error && <Alert>{error}</Alert>}
        {!error && <a href={`mailto:${COMPANY.email}?subject=UniSocial%20invite`} className="block"><Button className="w-full">Ask for an invite</Button></a>}
        <Button variant="ghost" className="w-full" onClick={() => auth.signOut("/login")}>Sign out</Button>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Tell us about your business" intro="Last step. No card needed to look around.">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true); setError("");
        try {
          const res = await api<{ tenantId: string }>("/v1/auth/business", {
            body: { businessName: f.get("businessName"), industry: f.get("industry") || undefined, currency: f.get("currency"), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || undefined, invite, acceptTerms: f.get("terms") === "on" },
          });
          try { sessionStorage.removeItem(INVITE_KEY); } catch { /* fine */ }
          router.replace(`/clients/${res.tenantId}`);
        } catch (err) { setError(errorText(err)); setBusy(false); }
      }}>
        {error && <Alert>{error}</Alert>}
        <Field label="Business name"><Input name="businessName" minLength={2} maxLength={120} autoComplete="organization" required /></Field>
        <Field label="What kind of business?"><Select name="industry" required defaultValue=""><option value="" disabled>Choose one</option>{BUSINESS_TYPES.map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <Field label="Currency you sell in"><Select name="currency" defaultValue="GBP">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <label className="flex items-start gap-2 text-xs text-muted">
          <input type="checkbox" name="terms" required className="mt-0.5" />
          <span>I agree to the <Link href="/terms" target="_blank" className="text-brand-600 underline">terms</Link> and have read the <Link href="/privacy" target="_blank" className="text-brand-600 underline">privacy notice</Link>.</span>
        </label>
        <Button className="w-full" disabled={busy}>{busy ? "Setting up…" : "Open my account"}</Button>
      </form>
    </AuthCard>
  );
}
export default function WelcomePage() { return <Suspense fallback={<div className="night" />}><Welcome /></Suspense>; }
