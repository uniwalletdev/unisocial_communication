import type { Tenant } from "../../generated/prisma/client.js";
import { config } from "../../config.js";
import { AppError } from "../../lib/errors.js";
import { FREE_AI_POSTS, isPaidPlan, PAID_PLANS, TRIAL_AI_POSTS, TRIAL_DAYS } from "../../lib/plans.js";
import { getRedis } from "../publishing/queue.js";

/** Null means the platform team looks after this client, so online billing doesn't apply. */
export function hasAccess(t: Pick<Tenant, "billingStatus">): boolean {
  return t.billingStatus === null || ["TRIALING", "ACTIVE", "PAST_DUE"].includes(t.billingStatus);
}

/** Connecting real accounts and publishing need a card on file. */
export function requireSubscription(t: Pick<Tenant, "billingStatus" | "trialUsed">) {
  if (hasAccess(t)) return;
  throw new AppError(402, "subscription_required", t.trialUsed
    ? "Your subscription has ended. Choose a plan to carry on."
    : `Choose a plan to start your ${TRIAL_DAYS} free days.`);
}

export function accountLimit(t: Pick<Tenant, "billingStatus" | "plan">): number {
  return t.billingStatus !== null && isPaidPlan(t.plan) ? PAID_PLANS[t.plan].accounts : Infinity;
}

type AiTenant = Pick<Tenant, "id" | "billingStatus" | "plan" | "trialUsed">;
function aiAllowance(t: AiTenant): { limit: number; key: string; free: boolean } | null {
  if (t.billingStatus === null) return null;
  if (t.billingStatus === "NONE") return { limit: FREE_AI_POSTS, key: `ai-posts:${t.id}:free`, free: true };
  if (t.billingStatus === "TRIALING") return { limit: TRIAL_AI_POSTS, key: `ai-posts:${t.id}:trial`, free: true };
  const month = new Date().toISOString().slice(0, 7);
  return { limit: isPaidPlan(t.plan) ? PAID_PLANS[t.plan].aiPosts : Infinity, key: `ai-posts:${t.id}:${month}`, free: false };
}

export async function aiUsage(t: AiTenant): Promise<{ used: number; limit: number } | null> {
  const a = aiAllowance(t);
  return a && Number.isFinite(a.limit) ? { used: Number((await getRedis().get(a.key)) ?? 0), limit: a.limit } : null;
}

/** Counts posts before asking the AI, so two requests at once can't both slip under the limit. Returns an undo. */
export async function reserveAiPosts(t: AiTenant, count: number): Promise<() => Promise<void>> {
  const a = aiAllowance(t);
  if (!a) return async () => {};
  if (t.billingStatus === "CANCELED") requireSubscription(t);
  const redis = getRedis();
  const taken: string[] = [];
  const undo = async () => { for (const k of taken.splice(0)) await redis.decrby(k, count); };
  const take = async (key: string, limit: number, ttl: number, message: (left: number) => string) => {
    const total = await redis.incrby(key, count);
    taken.push(key);
    await redis.expire(key, ttl);
    if (total > limit) {
      await undo();
      throw new AppError(402, "ai_limit", message(Math.max(0, limit - (total - count))));
    }
  };
  await take(a.key, a.limit, 400 * 24 * 3600, (left) =>
    left > 0 ? `You have ${left} AI post${left === 1 ? "" : "s"} left. Ask for fewer, or choose a bigger plan.`
      : t.billingStatus === "NONE" ? `You've used your ${FREE_AI_POSTS} free AI posts. Choose a plan to make more.`
        : t.billingStatus === "TRIALING" ? `You've used all ${TRIAL_AI_POSTS} AI posts in your free days. More open up when your plan starts.`
          : "You've used all your AI posts for this month. Choose a bigger plan, or wait until next month.");
  if (a.free) {
    await take(`ai-posts:all-free:${new Date().toISOString().slice(0, 10)}`, config.AI_FREE_DAILY_TOTAL, 2 * 24 * 3600,
      () => "Free AI posts are very busy today. Please try again tomorrow.");
  }
  return undo;
}
