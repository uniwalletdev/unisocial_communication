"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard } from "@/components/Public";
import { Alert, Button } from "@/components/ui";
import { api, auth, errorText } from "@/lib/api";

// A button rather than automatic, so email scanners that open links don't use it up.
export default function ConfirmPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <AuthCard title="Confirm your email" intro="One click and your account is ready.">
      {error && <Alert>{error} <Link href="/signup" className="underline">Sign up again</Link></Alert>}
      <Button className="w-full" disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try {
          const res = await api<{ token: string; tenantId: string }>("/v1/auth/signup/confirm", { public: true, body: { token } });
          auth.set(res.token);
          router.replace(`/clients/${res.tenantId}/settings`);
        } catch (e) { setError(errorText(e)); setBusy(false); }
      }}>{busy ? "Confirming…" : "Confirm and continue"}</Button>
    </AuthCard>
  );
}
