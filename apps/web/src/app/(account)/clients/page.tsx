"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { isStaff, useMe } from "@/components/AppShell";
import { InviteButton } from "@/components/InviteButton";
import { Alert, Badge, Button, Empty, PageHeader, Spinner, Stat } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { money, num, PLATFORM_LABEL } from "@/lib/format";

interface Row {
  id: string; name: string; plan: string; status: string; autopilotLevel: string; currency: string;
  postsPublished: number; clicks: number; whatsapp: number; orders: number; revenueMinor: number;
  awaitingApproval: number; failedPosts: number; brokenConnections: number;
}
interface TenantLite { id: string; name: string; plan: string; status: string; socialAccounts: { platform: string; status: string }[] }

export default function ClientsPage() {
  const router = useRouter();
  const me = useMe();
  const staff = isStaff(me);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tenants, setTenants] = useState<TenantLite[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<TenantLite[]>("/v1/tenants").then(setTenants).catch((e) => setError(errorText(e)));
    if (staff) api<Row[]>("/v1/analytics/portfolio?days=30").then(setRows).catch((e) => setError(errorText(e)));
  }, [staff]);

  const only = !staff && tenants?.length === 1 ? tenants[0]!.id : null;
  useEffect(() => { if (only) router.replace(`/clients/${only}`); }, [only, router]);

  if (error) return <Alert>{error}</Alert>;
  if (only) return <Spinner />;
  if (!tenants || (staff && !rows)) return <Spinner />;

  if (!staff) {
    return (
      <>
        <PageHeader title="My businesses" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tenants.map((t) => (
            <Link key={t.id} href={`/clients/${t.id}`} className="glass rounded-2xl p-5 hover:!border-brand-500">
              <div className="font-medium">{t.name}</div>
              <div className="mt-1 text-xs text-muted">{t.socialAccounts.length} connected accounts</div>
            </Link>
          ))}
        </div>
      </>
    );
  }

  const totals = rows!.reduce((a, r) => ({ posts: a.posts + r.postsPublished, clicks: a.clicks + r.clicks, orders: a.orders + r.orders, attention: a.attention + r.awaitingApproval + r.failedPosts + r.brokenConnections }), { posts: 0, clicks: 0, orders: 0, attention: 0 });
  const byId = new Map(tenants.map((t) => [t.id, t]));

  return (
    <>
      <PageHeader
        title="Clients"
        subtitle="Every brand you manage, last 30 days."
        action={<div className="flex gap-2"><InviteButton /><Link href="/clients/new"><Button>+ Onboard client</Button></Link></div>}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Active clients" value={rows!.length} />
        <Stat label="Posts published" value={num(totals.posts)} />
        <Stat label="Link clicks" value={num(totals.clicks)} />
        <Stat label="Needs attention" value={totals.attention} sub="approvals, failed posts, broken connections" />
      </div>
      {rows!.length === 0 ? (
        <Empty title="No clients yet">Onboard your first client to connect their socials and start publishing.</Empty>
      ) : (
        <div className="overflow-x-auto glass rounded-2xl">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Accounts</th>
                <th className="px-4 py-3 text-right font-medium">Posts</th>
                <th className="px-4 py-3 text-right font-medium">Clicks</th>
                <th className="px-4 py-3 text-right font-medium">WhatsApp</th>
                <th className="px-4 py-3 text-right font-medium">Orders</th>
                <th className="px-4 py-3 text-right font-medium">Revenue</th>
                <th className="px-4 py-3 font-medium">Attention</th>
              </tr>
            </thead>
            <tbody>
              {rows!.map((r) => {
                const t = byId.get(r.id);
                return (
                  <tr key={r.id} className="border-b border-line last:border-0 hover:bg-canvas">
                    <td className="px-4 py-3">
                      <Link href={`/clients/${r.id}`} className="font-medium hover:text-brand-600">{r.name}</Link>
                      <div className="mt-0.5 flex gap-1.5 text-xs text-muted">{r.plan.toLowerCase()} · {r.autopilotLevel.toLowerCase()} <Badge>{r.status}</Badge></div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">{[...new Set(t?.socialAccounts.map((a) => PLATFORM_LABEL[a.platform]))].join(", ") || "—"}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.postsPublished}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{num(r.clicks)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{num(r.whatsapp)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.orders}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(r.revenueMinor, r.currency)}</td>
                    <td className="space-x-1 px-4 py-3 text-xs">
                      {r.awaitingApproval > 0 && <Badge tone="PENDING">{`${r.awaitingApproval} to approve`}</Badge>}
                      {r.failedPosts > 0 && <Badge tone="FAILED">{`${r.failedPosts} failed`}</Badge>}
                      {r.brokenConnections > 0 && <Badge tone="EXPIRED">{`${r.brokenConnections} reconnect`}</Badge>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
