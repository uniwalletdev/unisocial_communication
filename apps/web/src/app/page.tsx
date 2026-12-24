"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Wordmark } from "@/components/Brand";
import { HeroScene } from "@/components/HeroScene";
import { PlanCards } from "@/components/Plans";
import { PublicFooter } from "@/components/Public";
import { VoiceDemo } from "@/components/VoiceDemo";
import { auth } from "@/lib/api";

const cta = "btn-glow inline-block rounded-full px-7 py-3.5 font-semibold transition";
const RESULTS = [["Saturday jollof trays", 12, 540], ["Behind the pot", 5, 225], ["Customer thank-you", 2, 90], ["New puff-puff box", 1, 18]] as const;

export default function Home() {
  const router = useRouter();
  useEffect(() => { if (auth.get()) router.replace("/clients"); }, [router]);
  return (
    <div className="night overflow-x-clip">
      <div className="sky" aria-hidden="true"><i /><i /><i /></div>
      <header className="sticky top-3 z-20 mx-auto max-w-6xl px-4">
        <div className="glass deep flex items-center justify-between rounded-full py-2 pl-5 pr-2">
          <Wordmark />
          <nav className="flex items-center gap-1 text-sm font-medium">
            <a href="#plans" className="hidden rounded-full px-4 py-2 hover:bg-canvas sm:block">Plans</a>
            <Link href="/login" className="rounded-full px-4 py-2 hover:bg-canvas">Sign in</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5">
        <section className="grid items-center gap-12 pb-20 pt-14 lg:grid-cols-[1.02fr_1fr] lg:pb-28 lg:pt-16">
          <div>
            <h1 className="text-[clamp(2.3rem,4.5vw,3.85rem)] font-bold leading-[1.08] tracking-[-0.03em]"><span className="line line-1">AI writes your posts. </span><span className="line line-2">Customers order. </span><span className="line line-3">You get paid.</span></h1>
            <p className="mt-7 max-w-[34rem] text-lg leading-relaxed text-[#eef4f6]">UniSocial is a social media manager and online shop in one, for small businesses. It writes and publishes your posts, takes orders on WhatsApp and in your shop, and shows you what sold.</p>
            <div className="mt-9"><Link href="/signup" className={`${cta} text-lg`}>Create a free account</Link></div>
            <p className="mt-4 max-w-md text-sm text-muted">Look around without a card. Add one when you connect your accounts, and your first 7 days are free.</p>
          </div>
          <HeroScene />
        </section>

        <section className="grid gap-10 py-16 lg:grid-cols-[0.8fr_1fr] lg:gap-20 lg:py-24">
          <div>
            <h2 className="text-4xl font-bold leading-[1.02] tracking-tight sm:text-5xl">Say it once. It fits everywhere.</h2>
            <p className="mt-5 max-w-md leading-relaxed text-[#eef4f6]">Tell UniSocial what you&apos;re selling. It writes a version for each network in your own voice, and you approve it before it goes out.</p>
          </div>
          <VoiceDemo />
        </section>

        <section className="grid items-center gap-10 py-16 lg:grid-cols-[1fr_0.8fr] lg:gap-20 lg:py-24">
          <div className="glass order-last rounded-[1.75rem] p-6 sm:p-8 lg:order-first">
            <ul className="space-y-6">
              {RESULTS.map(([name, orders, value]) => (
                <li key={name}>
                  <div className="flex items-baseline justify-between gap-4"><span>{name}</span><span className="display text-xl font-semibold tabular-nums">£{value}</span></div>
                  <div className="mt-2 h-3 rounded-full bg-canvas"><div className="h-3 rounded-full bg-gradient-to-r from-hibiscus to-mango shadow-[0_0_22px_-2px_#ff8a5c]" style={{ width: `${(value / 540) * 100}%` }} /></div>
                  <div className="mt-1.5 text-xs text-muted">{orders} {orders === 1 ? "order" : "orders"}</div>
                </li>
              ))}
            </ul>
            <p className="mt-6 text-xs text-muted">Example figures</p>
          </div>
          <div>
            <h2 className="text-4xl font-bold leading-[1.02] tracking-tight sm:text-5xl">Likes are nice. See the sales.</h2>
            <p className="mt-5 max-w-md leading-relaxed text-[#eef4f6]">Every post gets its own link. When someone orders through it, the sale is counted against that post, so you know what to make more of.</p>
          </div>
        </section>

        <section id="plans" className="scroll-mt-24 py-16 lg:py-24">
          <h2 className="text-4xl font-bold tracking-tight sm:text-5xl">Plans</h2>
          <p className="mb-10 mt-4 max-w-xl text-[#eef4f6]">Your first 7 days are free. After that you pay monthly until you cancel, which you can do online at any time.</p>
          <PlanCards highlight="GROWTH" action={(p) => <Link href="/signup" className={p.id === "GROWTH" ? `${cta} text-center` : "block rounded-full border border-line bg-canvas px-7 py-3.5 text-center font-semibold hover:bg-brand-50"}>Create a free account</Link>} />
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
