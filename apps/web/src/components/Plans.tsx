"use client";
import { useEffect, useState, type ReactNode } from "react";
import { api, errorText } from "@/lib/api";
import { money } from "@/lib/format";
import { Alert, Spinner } from "./ui";

const PRICE: Record<string, string> = { STARTER: "text-[#7df5d3]", GROWTH: "text-[#ffd07a]", PRO: "text-[#ffa3cd]" };

export interface PlanInfo { id: string; name: string; priceMinor: number; accounts: number; aiPosts: number; modules: string[] }
interface Plans { currency: string; trialDays: number; freeAiPosts: number; trialAiPosts: number; plans: PlanInfo[] }

export function PlanCards({ action, current, highlight }: { action: (p: PlanInfo) => ReactNode; current?: string; highlight?: string }) {
  const [data, setData] = useState<Plans | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api<Plans>("/v1/public/plans", { public: true }).then(setData).catch((e) => setError(errorText(e))); }, []);
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Spinner />;
  return (
    <div className="grid gap-5 md:grid-cols-3">
      {data.plans.map((p) => (
        <div key={p.id} className="relative flex">
          {p.id === highlight && <span className="absolute -inset-4 rounded-full bg-[radial-gradient(closest-side,#ffb545,#ff5c8699,transparent)] opacity-60 blur-xl" />}
          <section className={`glass relative flex w-full flex-col rounded-[1.5rem] p-6 ${p.id === current || p.id === highlight ? "lit deep !border-brand-600" : ""}`}>
          <h3 className="text-xl font-semibold">{p.name}{p.id === current && <span className="ml-2 text-xs font-normal text-brand-700">Your plan</span>}</h3>
          <p className="mt-2"><span className={`display ${PRICE[p.id] ?? ""} text-5xl font-bold tracking-tight tabular-nums`}>{money(p.priceMinor, data.currency)}</span> <span className="text-sm text-muted">a month</span></p>
          <ul className="mb-5 mt-4 flex-1 space-y-2 text-sm">
            <li>{p.accounts} social accounts</li>
            <li>{p.aiPosts} AI-written posts a month</li>
            <li>Schedule, publish and see results</li>
            {p.modules.includes("SELL") && <li>Online shop, card payments and WhatsApp orders</li>}
            {p.modules.includes("GROW") && <li>Autopilot that plans and writes for you</li>}
          </ul>
          {action(p)}
        </section>
        </div>
      ))}
    </div>
  );
}
