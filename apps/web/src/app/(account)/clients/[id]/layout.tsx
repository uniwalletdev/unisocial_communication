"use client";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { isStaff, useMe } from "@/components/AppShell";
import { TenantContext } from "@/components/tenant/TenantContext";
import { Alert, Badge, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import type { Tenant } from "@/lib/types";

export default function TenantLayout({ children }: { children: React.ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const pathname = usePathname();
  const me = useMe();
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      setTenant(await api<Tenant>(`/v1/tenants/${id}`));
    } catch (e) {
      setError(errorText(e));
    }
  }, [id]);
  useEffect(() => { reload(); }, [reload]);

  if (error) return <Alert>{error}</Alert>;
  if (!tenant) return <Spinner />;

  const base = `/clients/${id}`;
  const tabs = [
    { href: base, label: "Overview" },
    { href: `${base}/content`, label: "Content" },
    { href: `${base}/accounts`, label: "Social accounts" },
    ...(tenant.modules.includes("SELL") ? [{ href: `${base}/commerce`, label: "Store & sales" }, { href: `${base}/chat`, label: "Chat ordering" }] : []),
    ...(tenant.billingStatus ? [{ href: `${base}/billing`, label: "Plan & billing" }] : []),
    { href: `${base}/settings`, label: "Settings" },
  ];

  return (
    <TenantContext.Provider value={{ tenant, reload }}>
      <div className="mb-5">
        <Link href="/clients" className="text-xs text-muted hover:text-ink">← {isStaff(me) ? "All clients" : "My business"}</Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-3xl font-bold tracking-tight">{tenant.name}</h1>
          <Badge>{tenant.status}</Badge>
          <span className="text-xs text-muted">{tenant.plan.toLowerCase()} plan · {tenant.autopilotLevel.toLowerCase()} · {tenant.modules.map((m) => m.toLowerCase()).join(", ")}</span>
        </div>
      </div>
      <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((t) => {
          const active = t.href === base ? pathname === base : pathname.startsWith(t.href);
          return (
            <Link key={t.href} href={t.href} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${active ? "border-brand-500 font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}>
              {t.label}
            </Link>
          );
        })}
      </nav>
      {!pathname.endsWith("/billing") && <BillingNotice tenant={tenant} href={`${base}/billing`} />}
      {children}
    </TenantContext.Provider>
  );
}

function BillingNotice({ tenant, href }: { tenant: Tenant; href: string }) {
  const s = tenant.billingStatus;
  const text = s === "NONE" ? "You're looking around for free. Add a card to connect your accounts and start 7 free days."
    : s === "PAST_DUE" ? "Your last payment didn't go through. Update your card to keep posting."
      : s === "CANCELED" ? "Your subscription has ended, so nothing will be posted. Choose a plan to carry on."
        : s === "TRIALING" && tenant.trialEndsAt && !tenant.billingEndsAt ? `Your free trial ends on ${new Date(tenant.trialEndsAt).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.` : null;
  if (!text) return null;
  return (
    <div className="mb-6">
      <Alert kind={s === "PAST_DUE" || s === "CANCELED" ? "error" : "info"}>{text} <Link href={href} className="font-medium underline">Plan &amp; billing</Link></Alert>
    </div>
  );
}
