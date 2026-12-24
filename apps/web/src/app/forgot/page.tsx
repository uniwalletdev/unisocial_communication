"use client";
import Link from "next/link";
import { useState } from "react";
import { AuthCard } from "@/components/Public";
import { Alert, Button, Field, Input } from "@/components/ui";
import { api, errorText } from "@/lib/api";

export default function ForgotPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  return (
    <AuthCard title="Reset your password" intro={sent ? "If there's an account with that email, a link is on its way. It works for one hour." : "We'll email you a link to choose a new one."}>
      {!sent && (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          try { await api("/v1/auth/forgot", { public: true, body: { email: new FormData(e.currentTarget).get("email") } }); setSent(true); } catch (err) { setError(errorText(err)); }
        }}>
          {error && <Alert>{error}</Alert>}
          <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
          <Button className="w-full">Send the link</Button>
        </form>
      )}
      <p className="text-center text-xs"><Link href="/login" className="text-brand-600 hover:underline">Back to sign in</Link></p>
    </AuthCard>
  );
}
