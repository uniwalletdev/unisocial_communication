import type { Plan, ServiceModule } from "../generated/prisma/client.js";

/** Modules each plan is entitled to. A tenant may switch off modules it doesn't want. */
export const PLAN_MODULES: Record<Plan, ServiceModule[]> = {
  STARTER: ["PUBLISH", "REPORT", "CREATE"],
  GROWTH: ["PUBLISH", "REPORT", "CREATE", "SELL"],
  PRO: ["PUBLISH", "REPORT", "CREATE", "SELL", "GROW"],
  AGENCY: ["PUBLISH", "REPORT", "CREATE", "SELL", "GROW"],
};

export function allowedModules(plan: Plan, requested?: ServiceModule[]): ServiceModule[] {
  const entitled = PLAN_MODULES[plan];
  if (!requested) return entitled;
  return requested.filter((m) => entitled.includes(m));
}

export const TRIAL_DAYS = 7;
/** AI posts someone can make before adding a card. */
export const FREE_AI_POSTS = 3;
/** AI posts during the free days, whichever plan they picked. */
export const TRIAL_AI_POSTS = 20;

/** Plans people can buy online. Prices are monthly, in pence. AGENCY is arranged directly. */
export const PAID_PLANS = {
  STARTER: { name: "Starter", priceMinor: 1500, accounts: 3, aiPosts: 20 },
  GROWTH: { name: "Growth", priceMinor: 2900, accounts: 8, aiPosts: 60 },
  PRO: { name: "Pro", priceMinor: 5900, accounts: 15, aiPosts: 200 },
} as const satisfies Partial<Record<Plan, { name: string; priceMinor: number; accounts: number; aiPosts: number }>>;
export type PaidPlan = keyof typeof PAID_PLANS;
export const isPaidPlan = (p: string): p is PaidPlan => p in PAID_PLANS;
