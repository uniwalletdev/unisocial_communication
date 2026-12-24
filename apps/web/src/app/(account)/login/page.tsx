"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ClerkSignIn } from "@/components/ClerkForms";
import { Wordmark } from "@/components/Brand";
import { Alert, Button, Field, Input } from "@/components/ui";
import { api, auth, errorText } from "@/lib/api";
import { CLERK } from "@/lib/clerk";

export default function LoginPage() { return CLERK ? <ClerkSignIn /> : <PasswordLogin />; }

function PasswordLogin() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const res = await api<{ token: string }>("/v1/auth/login", { body: { email: f.get("email"), password: f.get("password") } });
      auth.set(res.token);
      router.replace("/clients");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="night grid place-items-center px-4 py-10">
      <div className="sky slow" aria-hidden="true"><i /><i /><i /></div>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-5 glass rounded-[1.75rem] p-7 sm:p-9">
        <div>
          <Link href="/" aria-label="UniSocial home" className="mb-5 inline-block"><Wordmark /></Link>
          <h1 className="text-3xl font-bold tracking-tight">Welcome back</h1>
          <p className="text-sm text-muted">Sign in to your account.</p>
        </div>
        {error && <Alert>{error}</Alert>}
        <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password"><Input name="password" type="password" autoComplete="current-password" required /></Field>
        <Button className="w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        <p className="flex justify-between text-xs"><Link href="/forgot" className="text-brand-600 hover:underline">Forgot your password?</Link><Link href="/signup" className="text-brand-600 hover:underline">Create an account</Link></p>
      </form>
    </div>
  );
}
