"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PlanCards } from "@/components/Plans";
import { Logo, PublicFooter } from "@/components/Public";
import { Button } from "@/components/ui";
import { auth } from "@/lib/api";

const STEPS = [
  ["Tell it about your business", "Add what you sell and how you like to sound. AI writes posts and captions to match, and you approve them."],
  ["Connect your accounts", "Sign in on each network's own page. Your passwords are never shared with us."],
  ["Post and sell", "Schedule posts, share your shop link, take orders on WhatsApp, and see which posts led to a sale."],
];

export default function Home() {
  const router = useRouter();
  useEffect(() => { if (auth.get()) router.replace("/clients"); }, [router]);
  return (
    <>
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-5">
        <span className="flex items-center gap-2 font-semibold"><Logo /> UniSocial</span>
        <Link href="/login" className="text-sm text-brand-600 hover:underline">Sign in</Link>
      </header>
      <main className="mx-auto max-w-5xl px-4">
        <section className="max-w-2xl py-14 md:py-20">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight md:text-5xl">Turn your social posts into orders</h1>
          <p className="mt-5 text-lg text-muted">UniSocial writes your posts, publishes them, and gives you a simple shop to sell from. You see which posts brought in money.</p>
          <div className="mt-8"><Link href="/signup"><Button>Create a free account</Button></Link></div>
          <p className="mt-3 text-sm text-muted">Look around without a card. Add one when you connect your accounts, and your first 7 days are free.</p>
        </section>
        <section className="grid gap-8 border-t border-line py-12 md:grid-cols-3">
          {STEPS.map(([t, d]) => <div key={t}><h2 className="font-semibold">{t}</h2><p className="mt-2 text-sm text-muted">{d}</p></div>)}
        </section>
        <section className="border-t border-line py-12">
          <h2 className="mb-6 text-2xl font-semibold">Plans</h2>
          <PlanCards action={() => <Link href="/signup"><Button variant="secondary" className="w-full">Create a free account</Button></Link>} />
          <p className="mt-4 text-sm text-muted">Billed monthly after 7 free days, until you cancel. You can cancel online at any time.</p>
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
