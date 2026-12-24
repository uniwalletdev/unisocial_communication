"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { PlanCards, type PlanInfo } from "@/components/Plans";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Button, Card, Empty, Spinner, Stat } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { money } from "@/lib/format";

interface Billing { status: string | null; plan: string; trialUsed: boolean; trialEndsAt: string | null; endsAt: string | null; ai: { used: number; limit: number } | null; available: boolean }
const day = (d: string) => new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
const LABEL: Record<string, string> = { NONE: "No plan yet", TRIALING: "Free trial", ACTIVE: "Active", PAST_DUE: "Payment failed", CANCELED: "Ended" };

function BillingInner() {
  const { tenant, reload } = useTenant();
  const router = useRouter();
  const session = useSearchParams().get("session_id");
  const [b, setB] = useState<Billing | null>(null);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/v1/tenants/${tenant.id}/billing`;
  const owner = can(tenant, "OWNER");

  const load = useCallback(async () => setB(await api<Billing>(base)), [base]);
  useEffect(() => {
    (async () => {
      try {
        if (session) {
          await api(`${base}/confirm`, { body: { sessionId: session } });
          router.replace(`/clients/${tenant.id}/billing`);
          await reload();
          setNotice({ kind: "success", text: "You're all set. Next, connect your social accounts." });
        }
        await load();
      } catch (e) { setNotice({ kind: "error", text: errorText(e) }); await load().catch(() => undefined); }
    })();
  }, [session, base, load, reload, router, tenant.id]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true); setNotice(null);
    try { await fn(); if (ok) { await load(); await reload(); setNotice({ kind: "success", text: ok }); } } catch (e) { setNotice({ kind: "error", text: errorText(e) }); } finally { setBusy(false); }
  };
  const go = (path: string, body?: unknown) => run(async () => { window.location.href = (await api<{ url: string }>(`${base}/${path}`, { method: "POST", body })).url; });

  if (!b) return notice ? <Alert>{notice.text}</Alert> : <Spinner />;
  if (!b.status) return <Empty title="Nothing to pay here">This account is looked after by the UniSocial team.</Empty>;
  const live = ["TRIALING", "ACTIVE", "PAST_DUE"].includes(b.status);
  const choose = (p: PlanInfo) => {
    if (live && p.id === b.plan) return <Button disabled variant="secondary">Current plan</Button>;
    if (!live) return <Button disabled={busy || !owner || !b.available} onClick={() => go("checkout", { plan: p.id })}>{b.trialUsed ? "Choose" : "Start 7 free days"}</Button>;
    return (
      <Button variant="secondary" disabled={busy || !owner} onClick={() => {
        const when = b.status === "TRIALING" ? "from the end of your free trial" : "now, with the difference for this month on your next bill";
        if (confirm(`Change to ${p.name} at ${money(p.priceMinor, "GBP")} a month? The new price applies ${when}.`)) run(() => api(`${base}/plan`, { body: { plan: p.id } }), `You're now on ${p.name}`);
      }}>Change to {p.name}</Button>
    );
  };

  return (
    <div className="space-y-6">
      {notice && <Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}{notice.kind === "success" && live && <> <Link href={`/clients/${tenant.id}/accounts`} className="underline">Connect accounts</Link></>}</Alert>}
      {!b.available && <Alert kind="info">Online payment isn&apos;t ready yet. Please check back soon.</Alert>}
      {!owner && <Alert kind="info">Only the account owner can change the plan.</Alert>}

      <div className="grid gap-3 sm:grid-cols-2">
        <Stat label="Plan" value={LABEL[b.status]} sub={
          b.endsAt ? `Cancelled. You can use it until ${day(b.endsAt)}, and you won't be charged again.`
            : b.status === "TRIALING" && b.trialEndsAt ? `First payment on ${day(b.trialEndsAt)}, unless you cancel before then` : undefined} />
        {b.ai && <Stat label={b.status === "ACTIVE" || b.status === "PAST_DUE" ? "AI posts this month" : "AI posts"} value={`${Math.min(b.ai.used, b.ai.limit)} of ${b.ai.limit}`} />}
      </div>

      <PlanCards current={live ? b.plan : undefined} action={choose} />
      {!live && !b.trialUsed && <p className="text-sm text-muted">You&apos;ll add your card on Stripe&apos;s secure page. After 7 free days you pay monthly until you cancel. Cancel before they end and you pay nothing.</p>}

      {live && owner && (
        <Card title="Card, invoices and cancelling">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => go("portal")}>Update card or see invoices</Button>
            {b.endsAt
              ? <Button size="sm" disabled={busy} onClick={() => run(() => api(`${base}/cancel`, { body: { resume: true } }), "Your plan will carry on")}>Keep my plan</Button>
              : <Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm("Cancel your plan? You can keep using it until the end of the time you've already got.")) run(() => api(`${base}/cancel`, { body: {} }), "Cancelled. You won't be charged again."); }}>Cancel plan</Button>}
          </div>
        </Card>
      )}
    </div>
  );
}
export default function BillingPage() { return <Suspense fallback={<Spinner />}><BillingInner /></Suspense>; }
