"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { LuCheck, LuChevronRight } from "react-icons/lu";
import { BarChart, Funnel } from "@/components/BarChart";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Card, PageHeader, Select, Spinner, Stat } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { words } from "@/lib/business";
import { money, num, PLATFORM_LABEL, shortDate } from "@/lib/format";
import type { ContentItem, Order } from "@/lib/types";

interface Counts { clicks: number; whatsapp: number; checkouts: number; orders: number; revenueMinor: number }
interface Overview {
  currency: string; days: number;
  totals: Counts & { storeViews: number; productViews: number; postsPublished: number; reach: number; engagement: number };
  funnel: { step: string; value: number }[];
  byPlatform: (Counts & { platform: string; posts: number; reach: number; engagement: number })[];
  topContent: (Counts & { id: string; title: string; type: string; reach: number; engagement: number })[];
  series: (Counts & { date: string })[];
}

export default function HomePage() {
  const { tenant } = useTenant();
  const w = words(tenant);
  const base = `/clients/${tenant.id}`;
  const sells = tenant.modules.includes("SELL");
  const [todo, setTodo] = useState<{ posts: number; orders: number }>({ posts: 0, orders: 0 });
  const [open, setOpen] = useState(false); // is any network ready to connect?
  const c = tenant.counts ?? {};

  useEffect(() => {
    api<{ platform: string; configured: boolean }[]>("/v1/platforms").then((p) => setOpen(p.some((x) => x.configured && x.platform !== "SANDBOX"))).catch(() => {});
    Promise.all([
      api<ContentItem[]>(`/v1/tenants/${tenant.id}/content?status=PENDING_APPROVAL`).catch(() => []),
      sells ? api<Order[]>(`/v1/tenants/${tenant.id}/orders?stage=NEW`).catch(() => []) : [],
    ]).then(([p, o]) => setTodo({ posts: p.length, orders: o.length }));
  }, [tenant.id, sells]);

  const steps = [
    { done: Boolean(tenant.brand?.description), title: "Tell us about your business", text: "Two sentences is enough. We'll use it to write posts that sound like you.", href: `${base}/settings` },
    ...(sells ? [
      { done: Boolean(c.products), title: `Add your ${w.food ? "menu" : "products"}`, text: "Paste the list you already have. We'll sort out names, sizes and prices.", href: `${base}/menu` },
      { done: Boolean(tenant.whatsappNumber), title: "Get orders on your WhatsApp", text: "Add your number and your shop page can take orders straight away.", href: `${base}/accounts` },
    ] : []),
    { done: Boolean(c.contentItems), title: "Make your first post", text: "Say what it's about and we'll write it. Then share it from your phone.", href: `${base}/content` },
    ...(open || c.socialAccounts ? [{ done: Boolean(c.socialAccounts), title: "Connect your social accounts", text: "Then your posts can go out by themselves.", href: `${base}/accounts` }] : []),
  ];
  const left = steps.filter((s) => !s.done);
  const next = left[0];

  return (
    <div className="space-y-6">
      <PageHeader title={next ? "Let's get you set up" : "Home"} subtitle={next ? `${steps.length - left.length} of ${steps.length} done` : undefined} />

      {(todo.orders > 0 || todo.posts > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {todo.orders > 0 && <Todo href={`${base}/orders`} title={`${todo.orders} new order${todo.orders === 1 ? "" : "s"}`} text="Confirm with your customer" />}
          {todo.posts > 0 && <Todo href={`${base}/content`} title={`${todo.posts} post${todo.posts === 1 ? "" : "s"} to check`} text="Approve them so they can go out" />}
        </div>
      )}

      {next && can(tenant, "MANAGER") && (
        <ol className="space-y-2.5">
          {steps.map((s) => (
            <li key={s.title}>
              <Link href={s.href} className={`flex items-center gap-4 rounded-2xl border p-4 transition ${s === next ? "border-brand-500 bg-brand-50" : "border-line hover:bg-canvas"}`}>
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border ${s.done ? "border-transparent bg-lagoon text-night" : "border-line"}`}>{s.done && <LuCheck aria-label="Done" />}</span>
                <span className="min-w-0 flex-1">
                  <span className={`block font-medium ${s.done ? "text-muted" : ""}`}>{s.title}</span>
                  {!s.done && <span className="block text-sm text-muted">{s.text}</span>}
                </span>
                <LuChevronRight aria-hidden="true" className="shrink-0 text-muted" />
              </Link>
            </li>
          ))}
        </ol>
      )}

      {tenant.modules.includes("REPORT") && <Results />}
    </div>
  );
}

function Todo({ href, title, text }: { href: string; title: string; text: string }) {
  return <Link href={href} className="btn-glow flex items-center justify-between rounded-2xl p-4"><span><span className="block text-lg font-semibold">{title}</span><span className="text-sm">{text}</span></span><LuChevronRight aria-hidden="true" /></Link>;
}

/** Only shown once there's something to show: a wall of zeros helps nobody. */
function Results() {
  const { tenant } = useTenant();
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState<"revenueMinor" | "clicks" | "orders">("clicks");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api<Overview>(`/v1/tenants/${tenant.id}/analytics/overview?days=${days}`).then((d) => {
    setData(d);
    if (!d.totals.clicks && d.totals.revenueMinor) setMetric("revenueMinor");
  }).catch((e) => setError(errorText(e))); }, [tenant.id, days]);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Spinner />;
  const t = data.totals;
  if (days === 30 && ![t.postsPublished, t.clicks, t.whatsapp, t.orders, t.revenueMinor, t.storeViews].some(Boolean)) {
    return <p className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">Your results will appear here: who visited your shop, who messaged you and what you sold.</p>;
  }
  const fmt = metric === "revenueMinor" ? (n: number) => money(n, data.currency) : (n: number) => n.toLocaleString();
  const label = { revenueMinor: "Sales", clicks: "Taps on your links", orders: "Paid orders" }[metric];
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">How it&apos;s going</h2>
        <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Dates" className="!w-40">
          <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Sales" value={money(t.revenueMinor, data.currency)} sub={`${num(t.orders)} paid order${t.orders === 1 ? "" : "s"}`} />
        <Stat label="Started a WhatsApp chat" value={num(t.whatsapp)} />
        <Stat label="Shop visits" value={num(t.storeViews + t.productViews)} sub={`${num(t.clicks)} from your posts`} />
        <Stat label="Posts sent out" value={t.postsPublished} sub={t.reach ? `${num(t.reach)} people reached` : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={`${label} per day`} className="lg:col-span-2" action={
          <select value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)} aria-label="Show" className="rounded-full border border-line bg-white px-3 py-1 text-xs">
            <option value="clicks">Taps</option><option value="orders">Orders</option><option value="revenueMinor">Sales</option>
          </select>}>
          <BarChart data={data.series.map((s) => ({ x: shortDate(s.date), y: s[metric] }))} format={fmt} label={label} />
        </Card>
        <Card title="From post to sale"><Funnel steps={data.funnel} /></Card>
      </div>
      {(data.byPlatform.length > 0 || data.topContent.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.byPlatform.length > 0 && <Card title="Where sales come from">
            <ul className="divide-y divide-line text-sm">{data.byPlatform.map((p) => (
              <li key={p.platform} className="flex justify-between gap-3 py-2"><span>{PLATFORM_LABEL[p.platform] ?? p.platform}<span className="ml-2 text-xs text-muted">{p.clicks} taps, {p.whatsapp} chats, {p.orders} orders</span></span><span className="font-medium tabular-nums">{money(p.revenueMinor, data.currency)}</span></li>
            ))}</ul>
          </Card>}
          {data.topContent.length > 0 && <Card title="Your best posts">
            <ul className="divide-y divide-line text-sm">{data.topContent.map((c) => (
              <li key={c.id} className="flex justify-between gap-3 py-2"><Link href={`/clients/${tenant.id}/content#${c.id}`} className="min-w-0 truncate hover:underline">{c.title}</Link><span className="shrink-0 font-medium tabular-nums">{money(c.revenueMinor, data.currency)}</span></li>
            ))}</ul>
          </Card>}
        </div>
      )}
    </section>
  );
}
