"use client";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { businessNav, isHere, isStaff, useMe, useRefreshMe } from "@/components/AppShell";
import { TenantContext } from "@/components/tenant/TenantContext";
import { Alert, Badge, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import type { Tenant } from "@/lib/types";

export default function TenantLayout({ children }: { children: React.ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const pathname = usePathname();
  const me = useMe();
  const refreshMe = useRefreshMe();
  const staff = isStaff(me);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try { setTenant(await api<Tenant>(`/v1/tenants/${id}`)); } catch (e) { setError(errorText(e)); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  const ready = Boolean(tenant);
  // On a phone, keep the current page in view in the row of pages.
  useEffect(() => { document.querySelector("nav[aria-label=Pages] [aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [pathname, ready]);
  const reload = useCallback(async () => { await Promise.all([load(), refreshMe().catch(() => {})]); }, [load, refreshMe]);

  if (error) return <Alert>{error}</Alert>;
  if (!tenant) return <Spinner />;

  return (
    <TenantContext.Provider value={{ tenant, reload }}>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        {staff && <Link href="/clients" className="w-full text-xs text-muted hover:text-ink">← All clients</Link>}
        <p className={staff ? "display text-3xl font-bold tracking-tight" : "text-sm font-medium text-muted"}>{tenant.name}</p>
        {staff && <><Badge>{tenant.status}</Badge><span className="text-xs text-muted">{tenant.plan.toLowerCase()} plan · {tenant.autopilotLevel.toLowerCase()}</span></>}
      </div>
      {/* On a computer, customers use the side menu instead. */}
      <nav aria-label="Pages" className={`no-bar -mx-4 mb-5 flex gap-1.5 overflow-x-auto px-4 pb-1 ${staff ? "" : "md:hidden"}`}>
        {businessNav(tenant).map((t) => (
          <Link key={t.href} href={t.href} aria-current={isHere(t.href, pathname) ? "page" : undefined}
            className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm ${isHere(t.href, pathname) ? "border-brand-500 bg-brand-50 font-medium text-brand-700" : "border-line text-muted hover:text-ink"}`}>
            <span aria-hidden="true">{t.icon}</span>{t.label}
          </Link>
        ))}
      </nav>
      {!pathname.endsWith("/billing") && <BillingNotice tenant={tenant} />}
      {children}
    </TenantContext.Provider>
  );
}

function BillingNotice({ tenant }: { tenant: Tenant }) {
  const s = tenant.billingStatus;
  const text = s === "PAST_DUE" ? "Your last payment didn't go through. Update your card to keep posting."
    : s === "CANCELED" ? "Your plan has ended, so nothing will be posted for you. Choose a plan to carry on."
      : s === "TRIALING" && tenant.trialEndsAt && !tenant.billingEndsAt ? `Your free trial ends on ${new Date(tenant.trialEndsAt).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.` : null;
  if (!text) return null;
  return <div className="mb-5"><Alert kind={s === "TRIALING" ? "info" : "error"}>{text} <Link href={`/clients/${tenant.id}/billing`} className="font-medium underline">See your plan</Link></Alert></div>;
}
