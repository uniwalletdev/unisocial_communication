"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ClerkSignUp } from "@/components/ClerkForms";
import { AuthCard } from "@/components/Public";
import { Alert, Button, Field, Input, Select, Spinner } from "@/components/ui";
import { api, auth, errorText } from "@/lib/api";
import { CLERK } from "@/lib/clerk";
import { COMPANY } from "@/lib/company";
import { CURRENCIES } from "@/lib/format";

function Signup() {
  const router = useRouter();
  const invite = useSearchParams().get("invite") ?? undefined;
  const [info, setInfo] = useState<{ mode: string; allowed: boolean } | null>(null);
  const [sentTo, setSentTo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/v1/auth/signup${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`, { public: true }).then(setInfo).catch((e) => setError(errorText(e)));
  }, [invite]);

  if (sentTo) return <AuthCard title="Check your email" intro={`We've sent a link to ${sentTo}. Open it to finish creating your account.`}><p className="text-xs text-muted">Nothing after a few minutes? Check your spam folder.</p></AuthCard>;
  if (!info) return <AuthCard title="Create your account">{error ? <Alert>{error}</Alert> : <Spinner />}</AuthCard>;
  if (!info.allowed) {
    return (
      <AuthCard title={invite ? "This invite can't be used" : info.mode === "closed" ? "Sign-ups are closed" : "UniSocial is invite-only for now"}
        intro={invite ? "It has expired or someone has already used it. Ask for a new one." : "We're starting with a small group of businesses."}>
        <a href={`mailto:${COMPANY.email}?subject=UniSocial%20invite`}><Button className="w-full">Ask for an invite</Button></a>
        <p className="text-center text-xs text-muted">Already have an account? <Link href="/login" className="text-brand-600 hover:underline">Sign in</Link></p>
      </AuthCard>
    );
  }
  if (CLERK) return <ClerkSignUp invite={invite} />;
  return (
    <AuthCard title="Create your account" intro="No card needed to look around.">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true); setError("");
        try {
          const res = await api<{ checkEmail?: boolean; token?: string; tenantId?: string }>("/v1/auth/signup", {
            public: true,
            body: {
              businessName: f.get("businessName"), name: f.get("name"), email: f.get("email"), password: f.get("password"), currency: f.get("currency"),
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || undefined, invite, acceptTerms: f.get("terms") === "on",
            },
          });
          if (res.token) { auth.set(res.token); router.replace(`/clients/${res.tenantId}/settings`); } else setSentTo(String(f.get("email")));
        } catch (err) { setError(errorText(err)); setBusy(false); }
      }}>
        {error && <Alert>{error}</Alert>}
        <Field label="Business name"><Input name="businessName" minLength={2} maxLength={120} autoComplete="organization" required /></Field>
        <Field label="Your name"><Input name="name" maxLength={120} autoComplete="name" required /></Field>
        <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password" hint="At least 8 characters"><Input name="password" type="password" minLength={8} maxLength={200} autoComplete="new-password" required /></Field>
        <Field label="Currency you sell in"><Select name="currency" defaultValue="GBP">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <label className="flex items-start gap-2 text-xs text-muted">
          <input type="checkbox" name="terms" required className="mt-0.5" />
          <span>I agree to the <Link href="/terms" target="_blank" className="text-brand-600 underline">terms</Link> and have read the <Link href="/privacy" target="_blank" className="text-brand-600 underline">privacy notice</Link>.</span>
        </label>
        <Button className="w-full" disabled={busy}>{busy ? "Creating…" : "Create account"}</Button>
      </form>
      <p className="text-center text-xs text-muted">Already have an account? <Link href="/login" className="text-brand-600 hover:underline">Sign in</Link></p>
    </AuthCard>
  );
}
export default function SignupPage() { return <Suspense fallback={<div className="night" />}><Signup /></Suspense>; }
