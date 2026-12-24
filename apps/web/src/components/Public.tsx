import Link from "next/link";
import type { ReactNode } from "react";
import { COMPANY } from "@/lib/company";

export const Logo = () => <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-500 text-sm font-semibold text-white">US</span>;

export function AuthCard({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-white p-8">
        <Link href="/" aria-label="UniSocial home" className="inline-block"><Logo /></Link>
        <div><h1 className="text-lg font-semibold">{title}</h1>{intro && <p className="mt-1 text-sm text-muted">{intro}</p>}</div>
        {children}
      </div>
    </main>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-line px-4 py-8 text-center text-xs text-muted">
      <p>{COMPANY.product} is run by {COMPANY.operator}.</p>
      <p className="mt-2 space-x-4"><Link href="/terms" className="hover:underline">Terms</Link><Link href="/privacy" className="hover:underline">Privacy</Link><a href={`mailto:${COMPANY.email}`} className="hover:underline">Contact</a></p>
    </footer>
  );
}

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <main className="mx-auto max-w-2xl px-4 py-12">
        <Link href="/" aria-label="UniSocial home" className="mb-8 inline-block"><Logo /></Link>
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mt-1 text-sm text-muted">Last updated {COMPANY.updated}</p>
        <div className="mt-8 space-y-4 text-sm leading-6 [&_h2]:pt-4 [&_h2]:text-base [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">{children}</div>
      </main>
      <PublicFooter />
    </>
  );
}
