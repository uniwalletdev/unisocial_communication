"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { LuHouse, LuImage, LuMessageCircle, LuPlug, LuSettings, LuShoppingBag, LuStore, LuWallet } from "react-icons/lu";
import { api, auth, errorText } from "@/lib/api";
import { words } from "@/lib/business";
import { CLERK } from "@/lib/clerk";
import type { Me } from "@/lib/types";
import { Wordmark } from "./Brand";
import { Alert, Button, Spinner } from "./ui";

const MeContext = createContext<{ me: Me; refresh: () => Promise<void> } | null>(null);
export const useMe = () => useContext(MeContext)!.me;
export const useRefreshMe = () => useContext(MeContext)!.refresh;

/** The pages of one business, in the order people need them. */
export function businessNav(t: { id: string; name: string; industry: string | null; modules: string[]; billingStatus: string | null }) {
  const base = `/clients/${t.id}`;
  const sells = t.modules.includes("SELL");
  return [
    { href: base, label: "Home", icon: <LuHouse /> },
    { href: `${base}/content`, label: "Posts", icon: <LuImage /> },
    ...(sells ? [
      { href: `${base}/menu`, label: words(t).page, icon: <LuStore /> },
      { href: `${base}/orders`, label: "Orders", icon: <LuShoppingBag /> },
      { href: `${base}/chat`, label: "Messages", icon: <LuMessageCircle /> },
    ] : []),
    { href: `${base}/accounts`, label: "Connect", icon: <LuPlug /> },
    ...(t.billingStatus ? [{ href: `${base}/billing`, label: "Plan", icon: <LuWallet /> }] : []),
    { href: `${base}/settings`, label: "Settings", icon: <LuSettings /> },
  ];
}
export const isHere = (href: string, pathname: string) => (/^\/clients\/[^/]+$/.test(href) ? pathname === href : pathname.startsWith(href));
export const isStaff = (me: Me) => me.platformRole === "ADMIN" || me.platformRole === "STAFF";

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    (async () => {
      const door = window.location.pathname.startsWith("/admin") ? "/backoffice" : "/login";
      if (!(await auth.token())) return router.replace(door);
      try {
        const who = await api<Me>("/v1/auth/me");
        if (CLERK && !isStaff(who) && !who.memberships.length) return router.replace("/welcome");
        setMe(who);
      } catch (e) {
        if (!CLERK) router.replace("/login");
        else setProblem(errorText(e));
      }
    })();
  }, [router]);

  const refresh = useCallback(async () => setMe(await api<Me>("/v1/auth/me")), []);

  if (problem) {
    return (
      <div className="night grid place-items-center p-4">
        <div className="glass max-w-md space-y-4 rounded-3xl p-7"><Alert>{problem}</Alert><Button onClick={() => auth.signOut()}>Sign out and try again</Button></div>
      </div>
    );
  }

  if (!me) return <div className="night"><Spinner /></div>;

  const openId = /^\/clients\/([^/]+)/.exec(pathname)?.[1];
  const business = (me.memberships.find((m) => m.tenant.id === openId) ?? (me.memberships.length === 1 ? me.memberships[0] : undefined))?.tenant;
  const several = me.memberships.length > 1 ? [{ href: "/clients", label: "All my businesses", icon: null }] : [];
  const nav: { href: string; label: string; icon: ReactNode }[] = isStaff(me)
    ? [{ href: "/admin", label: "Back office", icon: null }, { href: "/clients", label: "Clients", icon: null }]
    : [...(business ? businessNav(business) : []), ...several];
  const here = (href: string) => (href === "/clients" && !isStaff(me) ? pathname === href : isHere(href, pathname));
  const signOut = () => void auth.signOut();
  const profile = isStaff(me) ? undefined : auth.openProfile;
  return (
    <MeContext.Provider value={{ me, refresh }}>
      <div className="night flex">
        <aside className="hidden sticky top-4 m-4 mr-0 h-[calc(100vh-2rem)] w-56 shrink-0 rounded-3xl glass md:flex md:flex-col">
          <Link href="/clients" className="flex items-center gap-2 px-5 py-5 font-semibold">
            <Wordmark />
          </Link>
          <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} aria-current={here(n.href) ? "page" : undefined} className={`flex items-center gap-3 rounded-full px-4 py-2.5 text-sm ${here(n.href) ? "bg-brand-50 font-medium text-brand-700" : "text-muted hover:bg-canvas hover:text-ink"}`}>
                {n.icon && <span aria-hidden="true" className="text-lg">{n.icon}</span>}{n.label}
              </Link>
            ))}
          </nav>
          <div className="border-t border-line p-4 text-xs">
            <div className="font-medium">{me.name}</div>
            <div className="truncate text-muted">{me.email}</div>
            <div className="mt-2 flex gap-4">
              {profile && <button className="text-brand-600 hover:underline" onClick={profile}>My account</button>}
              <button className="text-brand-600 hover:underline" onClick={signOut}>Sign out</button>
            </div>
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <header className="flex items-center gap-4 glass sticky top-2 z-20 mx-2 mt-2 rounded-full px-5 py-3 text-sm md:hidden">
            {isStaff(me) ? nav.map((n) => <Link key={n.href} href={n.href} className={here(n.href) ? "font-medium text-brand-700" : "text-muted"}>{n.label}</Link>)
              : <Link href="/clients" aria-label="UniSocial home"><Wordmark /></Link>}
            <button className="ml-auto text-brand-600" onClick={signOut}>Sign out</button>
          </header>
          <main className="mx-auto min-w-0 max-w-6xl px-4 py-6 md:px-8">{children}</main>
        </div>
      </div>
    </MeContext.Provider>
  );
}
