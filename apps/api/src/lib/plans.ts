import type { Plan, ServiceModule } from "../generated/prisma/client.js";

/** Modules each plan is entitled to. A tenant may switch off modules it doesn't want. */
export const PLAN_MODULES: Record<Plan, ServiceModule[]> = {
  STARTER: ["PUBLISH", "REPORT"],
  GROWTH: ["PUBLISH", "REPORT", "CREATE", "SELL"],
  PRO: ["PUBLISH", "REPORT", "CREATE", "SELL", "GROW"],
  AGENCY: ["PUBLISH", "REPORT", "CREATE", "SELL", "GROW"],
};

export function allowedModules(plan: Plan, requested?: ServiceModule[]): ServiceModule[] {
  const entitled = PLAN_MODULES[plan];
  if (!requested) return entitled;
  return requested.filter((m) => entitled.includes(m));
}
