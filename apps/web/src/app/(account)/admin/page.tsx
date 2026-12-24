"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { InviteButton } from "@/components/InviteButton";
import { Alert, Badge, Card, Input, PageHeader, Select, Spinner, Stat } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { money, shortDate } from "@/lib/format";

interface Customer {
  id: string; name: string; plan: string; billing: string; joinedAt: string; trialEndsAt: string | null; endsAt: string | null; owner: { name: string; email: string } | null;
  accounts: number; ai: { used: number; limit: number } | null; posted: number; failedPosts: number; brokenConnections: number;
}
interface Overview {
  totals: Record<"newThisWeek" | "noCard" | "trialing" | "paying" | "paymentFailed" | "cancelled" | "managed" | "monthlyIncomeMinor" | "postedThisWeek" | "failedThisWeek", number>;
  freeAiToday: { used: number; limit: number }; setup: { signup: string; wantsOpen: boolean; email: boolean; payments: boolean }; customers: Customer[];
}
const LABEL: Record<string, string> = { MANAGED: "managed by you", NONE: "no card yet", TRIALING: "free trial", ACTIVE: "paying", PAST_DUE: "payment failed", CANCELED: "cancelled" };
const SIGNUP: Record<string, string> = { open: "open to everyone", invite: "invite-only", closed: "closed" };
const needsHelp = (c: Customer) => c.billing === "PAST_DUE" || c.failedPosts > 0 || c.brokenConnections > 0;

export default function AdminPage() {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [show, setShow] = useState("ALL");
  const [q, setQ] = useState("");
  useEffect(() => {
    const load = () => api<Overview>("/v1/admin/overview").then((d) => { setO(d); setError(""); }).catch((e) => setError(errorText(e)));
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  const rows = useMemo(() => (o?.customers ?? []).filter((c) =>
    (show === "ALL" || (show === "HELP" ? needsHelp(c) : c.billing === show)) &&
    `${c.name} ${c.owner?.name ?? ""} ${c.owner?.email ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())), [o, show, q]);

  if (!o) return error ? <Alert>{error}</Alert> : <Spinner />;
  const t = o.totals;
  const missing = [!o.setup.email && "email", !o.setup.payments && "Stripe payments"].filter(Boolean).join(" and ");
  return (
    <div className="space-y-6">
      <PageHeader title="Back office" subtitle={`Sign-up is ${SIGNUP[o.setup.signup]}. Updates every minute.`} action={<InviteButton />} />
      {error && <Alert>{error}</Alert>}
      {missing && <Alert kind="info">Not set up yet: {missing}. {o.setup.signup === "open" ? "People can join, but can't pay or connect accounts until payments are ready." : o.setup.wantsOpen ? "Sign-up stays invite-only until this is done." : "You'll need this before opening sign-up to everyone."}</Alert>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Monthly income" value={money(t.monthlyIncomeMinor, "GBP")} sub="Paying plans, before fees and tax" />
        <Stat label="Paying" value={t.paying} sub={t.paymentFailed ? `${t.paymentFailed} with a failed payment` : undefined} />
        <Stat label="On free trial" value={t.trialing} sub={`${t.noCard} signed up without a card`} />
        <Stat label="New this week" value={t.newThisWeek} sub={`${t.cancelled} cancelled in total`} />
        <Stat label="Posts published" value={t.postedThisWeek} sub="Last 7 days" />
        <Stat label="Posts failed" value={t.failedThisWeek} sub="Last 7 days" />
        <Stat label="Free AI posts today" value={`${Math.min(o.freeAiToday.used, o.freeAiToday.limit)} of ${o.freeAiToday.limit}`} sub="Everyone not paying yet" />
        <Stat label="Managed by you" value={t.managed} />
      </div>
      <Card title="Businesses">
        <div className="mb-4 flex flex-wrap gap-2">
          <Input aria-label="Search" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-60" />
          <Select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)} className="max-w-48">
            <option value="ALL">Everyone</option><option value="HELP">Needs attention</option>{Object.entries(LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted"><tr>{["Business", "Billing", "Joined", "Accounts", "AI posts", "Posted (7 days)", "Attention"].map((h) => <th key={h} className="whitespace-nowrap py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="border-b border-line last:border-0">
                  <td className="py-3 pr-4"><Link href={`/clients/${c.id}`} className="font-medium hover:text-brand-600">{c.name}</Link><div className="text-xs text-muted">{c.owner?.email ?? "No owner login"}</div></td>
                  <td className="whitespace-nowrap py-3 pr-4"><Badge tone={c.billing}>{LABEL[c.billing] ?? c.billing}</Badge>
                    <div className="mt-1 text-xs text-muted">{c.endsAt ? `ends ${shortDate(c.endsAt)}` : c.billing === "TRIALING" && c.trialEndsAt ? `until ${shortDate(c.trialEndsAt)}` : c.billing !== "NONE" ? c.plan.toLowerCase() : ""}</div></td>
                  <td className="whitespace-nowrap py-3 pr-4 text-muted">{shortDate(c.joinedAt)}</td>
                  <td className="py-3 pr-4 tabular-nums">{c.accounts}</td>
                  <td className="whitespace-nowrap py-3 pr-4 tabular-nums">{c.ai ? `${Math.min(c.ai.used, c.ai.limit)} of ${c.ai.limit}` : "No limit"}</td>
                  <td className="py-3 pr-4 tabular-nums">{c.posted}</td>
                  <td className="space-x-1 whitespace-nowrap py-3 text-xs">{c.failedPosts > 0 && <Badge tone="FAILED">{`${c.failedPosts} failed`}</Badge>}{c.brokenConnections > 0 && <Badge tone="EXPIRED">{`${c.brokenConnections} to reconnect`}</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="py-6 text-center text-sm text-muted">{o.customers.length ? "Nobody matches." : "No businesses yet. Invite your first one."}</p>}
        </div>
      </Card>
    </div>
  );
}
