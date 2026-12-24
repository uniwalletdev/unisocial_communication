import Link from "next/link";
import type { ReactNode } from "react";
import { Wordmark } from "@/components/Brand";
import { COMPANY } from "@/lib/company";

export const Logo = () => <Wordmark className="text-xl" />;

export function AuthCard({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <main className="night grid place-items-center px-4 py-10">
      <div className="sky slow" aria-hidden="true"><i /><i /><i /></div>
      <div className="glass w-full max-w-md space-y-5 rounded-[1.75rem] p-7 sm:p-9">
        <Link href="/" aria-label="UniSocial home" className="inline-block"><Logo /></Link>
        <div><h1 className="text-3xl font-bold leading-tight tracking-tight">{title}</h1>{intro && <p className="mt-1 text-sm text-muted">{intro}</p>}</div>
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
    <div className="night">
      <main className="mx-auto max-w-2xl px-5 py-12">
        <Link href="/" aria-label="UniSocial home" className="mb-8 inline-block"><Logo /></Link>
        <h1 className="text-4xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted">Last updated {COMPANY.updated}</p>
        <div className="mt-8 space-y-4 leading-7 text-[#dcf1ec] [&_h2]:pt-4 [&_h2]:text-xl [&_h2]:text-ink [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">{children}</div>
      </main>
      <PublicFooter />
    </div>
  );
}
