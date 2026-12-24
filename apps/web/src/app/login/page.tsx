"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { api, auth, errorText } from "@/lib/api";

export default function LoginPage() {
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
    <div className="grid min-h-screen place-items-center px-4">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-white p-8">
        <div>
          <div className="mb-4 grid h-9 w-9 place-items-center rounded-lg bg-brand-500 text-sm font-semibold text-white">US</div>
          <h1 className="text-lg font-semibold">Sign in to UniSocial</h1>
          <p className="text-sm text-muted">Your social growth back office.</p>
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
