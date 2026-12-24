"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { AuthCard } from "@/components/Public";
import { Alert, Button, Field, Input } from "@/components/ui";
import { api, auth, errorText } from "@/lib/api";

export default function ResetPage() {
  const { token } = useParams<{ token: string }>();
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  return (
    <AuthCard title={done ? "Password changed" : "Choose a new password"} intro={done ? "You've been signed out everywhere else." : undefined}>
      {done ? <Link href="/login"><Button className="w-full">Sign in</Button></Link> : (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          try { await api("/v1/auth/reset", { public: true, body: { token, password: new FormData(e.currentTarget).get("password") } }); auth.clear(); setDone(true); } catch (err) { setError(errorText(err)); }
        }}>
          {error && <Alert>{error} <Link href="/forgot" className="underline">Get a new link</Link></Alert>}
          <Field label="New password" hint="At least 8 characters"><Input name="password" type="password" minLength={8} maxLength={200} autoComplete="new-password" required /></Field>
          <Button className="w-full">Save password</Button>
        </form>
      )}
    </AuthCard>
  );
}
