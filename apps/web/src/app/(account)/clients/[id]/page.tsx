"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { BarChart, Funnel } from "@/components/BarChart";
import { useTenant } from "@/components/tenant/TenantContext";
import { Alert, Card, Empty, Select, Spinner, Stat } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { money, num, PLATFORM_LABEL, shortDate } from "@/lib/format";

interface Counts { clicks: number; whatsapp: number; checkouts: number; orders: number; revenueMinor: number }
interface Overview {
  currency: string; days: number;
  totals: Counts & { storeViews: number; productViews: number; postsPublished: number; reach: number; engagement: number };
  funnel: { step: string; value: number }[];
  byPlatform: (Counts & { platform: string; posts: number; reach: number; engagement: number })[];
  topContent: (Counts & { id: string; title: string; type: string; reach: number; engagement: number })[];
  series: (Counts & { date: string })[];
}

export default function OverviewPage() {
  const { tenant } = useTenant();
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState<"revenueMinor" | "clicks" | "orders">("clicks");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!tenant.modules.includes("REPORT")) return;
    setData(null);
    api<Overview>(`/v1/tenants/${tenant.id}/analytics/overview?days=${days}`).then(setData).catch((e) => setError(errorText(e)));
  }, [tenant, days]);

  if (!tenant.modules.includes("REPORT")) return <Empty title="Reporting isn't enabled for this client" />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Spinner />;

  const t = data.totals;
  const fmt = metric === "revenueMinor" ? (n: number) => money(n, data.currency) : (n: number) => n.toLocaleString();
  const metricLabel = { revenueMinor: "Revenue", clicks: "Link clicks", orders: "Paid orders" }[metric];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">From posts to paid orders: what each platform and post actually drove.</p>
        <div className="flex gap-2">
          <Select value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)} aria-label="Metric" className="w-40">
            <option value="clicks">Link clicks</option><option value="orders">Paid orders</option><option value="revenueMinor">Revenue</option>
          </Select>
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Date range" className="w-40">
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Posts published" value={t.postsPublished} sub={`${num(t.reach)} reach`} />
        <Stat label="Link clicks" value={num(t.clicks)} sub={`${num(t.storeViews + t.productViews)} store views`} />
        <Stat label="WhatsApp chats" value={num(t.whatsapp)} />
        <Stat label="Paid orders" value={num(t.orders)} />
        <Stat label="Revenue" value={money(t.revenueMinor, data.currency)} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={`${metricLabel} per day`} className="lg:col-span-2">
          <BarChart data={data.series.map((s) => ({ x: shortDate(s.date), y: s[metric] }))} format={fmt} label={metricLabel} />
        </Card>
        <Card title="Social → sale funnel"><Funnel steps={data.funnel} /></Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="By platform">
          {data.byPlatform.length === 0 ? <p className="text-sm text-muted">No activity yet.</p> : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted"><tr><th className="pb-2 font-medium">Platform</th><th className="pb-2 text-right font-medium">Posts</th><th className="pb-2 text-right font-medium">Clicks</th><th className="pb-2 text-right font-medium">Chats</th><th className="pb-2 text-right font-medium">Orders</th><th className="pb-2 text-right font-medium">Revenue</th></tr></thead>
              <tbody>
                {data.byPlatform.map((p) => (
                  <tr key={p.platform} className="border-t border-line">
                    <td className="py-2">{PLATFORM_LABEL[p.platform] ?? p.platform}</td>
                    <td className="py-2 text-right tabular-nums">{p.posts}</td>
                    <td className="py-2 text-right tabular-nums">{p.clicks}</td>
                    <td className="py-2 text-right tabular-nums">{p.whatsapp}</td>
                    <td className="py-2 text-right tabular-nums">{p.orders}</td>
                    <td className="py-2 text-right tabular-nums">{money(p.revenueMinor, data.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Posts that made money">
          {data.topContent.length === 0 ? <p className="text-sm text-muted">Publish posts linked to a product to see attribution here.</p> : (
            <ol className="space-y-3">
              {data.topContent.map((c, i) => (
                <li key={c.id} className="flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <span className="mr-2 text-muted">{i + 1}.</span>
                    <Link href={`/clients/${tenant.id}/content#${c.id}`} className="font-medium hover:text-brand-600">{c.title}</Link>
                    <div className="ml-5 text-xs text-muted">{c.type.toLowerCase()} · {c.clicks} clicks · {c.whatsapp} chats · {c.orders} orders</div>
                  </div>
                  <div className="shrink-0 font-medium tabular-nums">{money(c.revenueMinor, data.currency)}</div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </div>
  );
}
