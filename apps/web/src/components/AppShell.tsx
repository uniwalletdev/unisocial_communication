"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, auth, errorText } from "@/lib/api";
import { CLERK } from "@/lib/clerk";
import type { Me } from "@/lib/types";
import { Wordmark } from "./Brand";
import { Alert, Button, Spinner } from "./ui";

const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext)!;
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

  if (problem) {
    return (
      <div className="night grid place-items-center p-4">
        <div className="glass max-w-md space-y-4 rounded-3xl p-7"><Alert>{problem}</Alert><Button onClick={() => auth.signOut()}>Sign out and try again</Button></div>
      </div>
    );
  }

  if (!me) return <div className="night"><Spinner /></div>;

  const nav = isStaff(me)
    ? [{ href: "/admin", label: "Back office" }, { href: "/clients", label: "Clients" }]
    : [{ href: "/clients", label: "My business" }];
  const signOut = () => void auth.signOut();
  const profile = isStaff(me) ? undefined : auth.openProfile;
  return (
    <MeContext.Provider value={me}>
      <div className="night flex">
        <aside className="hidden sticky top-4 m-4 mr-0 h-[calc(100vh-2rem)] w-56 shrink-0 rounded-3xl glass md:flex md:flex-col">
          <Link href="/clients" className="flex items-center gap-2 px-5 py-5 font-semibold">
            <Wordmark />
          </Link>
          <nav className="flex-1 px-3">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className={`block rounded-full px-4 py-2.5 text-sm ${pathname.startsWith(n.href) ? "bg-brand-50 font-medium text-brand-700" : "text-muted hover:bg-canvas hover:text-ink"}`}>
                {n.label}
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
            {nav.map((n) => <Link key={n.href} href={n.href} className={pathname.startsWith(n.href) ? "font-medium text-brand-700" : "text-muted"}>{n.label}</Link>)}
            <button className="ml-auto text-brand-600" onClick={signOut}>Sign out</button>
          </header>
          <main className="min-w-0 px-4 py-6 md:px-8">{children}</main>
        </div>
      </div>
    </MeContext.Provider>
  );
}
