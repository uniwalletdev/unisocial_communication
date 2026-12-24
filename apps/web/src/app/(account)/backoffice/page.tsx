"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard } from "@/components/Public";
import { Alert, Button, Field, Input } from "@/components/ui";
import { api, auth, errorText } from "@/lib/api";

export default function BackOfficeLogin() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <AuthCard title="Back office" intro="For the UniSocial team.">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true); setError("");
        try {
          const res = await api<{ token: string }>("/v1/auth/back-office", { public: true, body: { email: f.get("email"), password: f.get("password") } });
          auth.set(res.token);
          router.replace("/admin");
        } catch (err) { setError(errorText(err)); setBusy(false); }
      }}>
        {error && <Alert>{error}</Alert>}
        <Field label="Email"><Input name="email" type="email" autoComplete="username" required /></Field>
        <Field label="Password"><Input name="password" type="password" autoComplete="current-password" required /></Field>
        <Button className="w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
      </form>
    </AuthCard>
  );
}
