"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { api, auth, errorText } from "@/lib/api";

export default function SetupPage() {
  const router = useRouter();
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const res = await api<{ token: string }>("/v1/auth/bootstrap", { body: Object.fromEntries(f) });
      auth.set(res.token);
      router.replace("/clients");
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className="grid min-h-screen place-items-center px-4">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-white p-8">
        <div>
          <h1 className="text-lg font-semibold">Set up your platform</h1>
          <p className="text-sm text-muted">Create the first admin account. This only works once.</p>
        </div>
        {error && <Alert>{error}</Alert>}
        <Field label="Your name"><Input name="name" required /></Field>
        <Field label="Email"><Input name="email" type="email" required /></Field>
        <Field label="Password" hint="At least 8 characters"><Input name="password" type="password" minLength={8} required /></Field>
        <Button className="w-full">Create admin</Button>
      </form>
    </div>
  );
}
