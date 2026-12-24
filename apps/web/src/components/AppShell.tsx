"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, auth } from "@/lib/api";
import type { Me } from "@/lib/types";
import { Spinner } from "./ui";

const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext)!;
export const isStaff = (me: Me) => me.platformRole === "ADMIN" || me.platformRole === "STAFF";

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    if (!auth.get()) {
      router.replace("/login");
      return;
    }
    api<Me>("/v1/auth/me").then(setMe).catch(() => router.replace("/login"));
  }, [router]);

  if (!me) return <Spinner />;

  const nav = isStaff(me)
    ? [{ href: "/admin", label: "Back office" }, { href: "/clients", label: "Clients" }]
    : [{ href: "/clients", label: "My business" }];
  const signOut = () => { auth.clear(); router.replace("/login"); };
  return (
    <MeContext.Provider value={me}>
      <div className="flex min-h-screen">
        <aside className="hidden w-56 shrink-0 border-r border-line bg-white md:flex md:flex-col">
          <Link href="/clients" className="flex items-center gap-2 px-5 py-5 font-semibold">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-500 text-xs text-white">US</span>
            UniSocial
          </Link>
          <nav className="flex-1 px-3">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className={`block rounded-lg px-3 py-2 text-sm ${pathname.startsWith(n.href) ? "bg-brand-50 font-medium text-brand-700" : "text-muted hover:bg-canvas hover:text-ink"}`}>
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="border-t border-line p-4 text-xs">
            <div className="font-medium">{me.name}</div>
            <div className="truncate text-muted">{me.email}</div>
            <button className="mt-2 text-brand-600 hover:underline" onClick={signOut}>Sign out</button>
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <header className="flex items-center gap-4 border-b border-line bg-white px-4 py-3 text-sm md:hidden">
            {nav.map((n) => <Link key={n.href} href={n.href} className={pathname.startsWith(n.href) ? "font-medium text-brand-700" : "text-muted"}>{n.label}</Link>)}
            <button className="ml-auto text-brand-600" onClick={signOut}>Sign out</button>
          </header>
          <main className="min-w-0 px-4 py-6 md:px-8">{children}</main>
        </div>
      </div>
    </MeContext.Provider>
  );
}
