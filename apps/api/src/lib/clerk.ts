import { verifyToken } from "@clerk/backend";
import { config } from "../config.js";
import type { User } from "../generated/prisma/client.js";
import { AppError } from "./errors.js";
import { isWebUrl } from "./origins.js";
import { prisma } from "./prisma.js";

/** Customers sign in with Clerk once this is set. The back office never uses it. */
export const clerkEnabled = () => Boolean(config.CLERK_SECRET_KEY);

/** Clerk signs with RS256; our own tokens are HS256. This only picks which check to run, it proves nothing. */
export function looksLikeClerkToken(token: string): boolean {
  try {
    return JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString("utf8")).alg === "RS256";
  } catch {
    return false;
  }
}

interface ClerkUser {
  id: string; first_name: string | null; last_name: string | null; primary_email_address_id: string | null;
  email_addresses: { id: string; email_address: string; verification: { status: string } | null }[];
}

/** Checks the token, then finds (or creates) our matching user. Returns null if the token isn't valid. */
export async function clerkUser(token: string): Promise<User | null> {
  let claims;
  try {
    claims = await verifyToken(token, { secretKey: config.CLERK_SECRET_KEY, jwtKey: config.CLERK_JWT_KEY });
  } catch {
    return null;
  }
  // The token must have been issued to one of our own websites, not some other site.
  if (!claims.sub || !claims.azp || !isWebUrl(claims.azp)) return null;
  return (await prisma.user.findUnique({ where: { clerkUserId: claims.sub } })) ?? linkUser(claims.sub);
}

async function linkUser(clerkUserId: string): Promise<User> {
  const res = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(clerkUserId)}`, {
    headers: { Authorization: `Bearer ${config.CLERK_SECRET_KEY}` }, signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res?.ok) {
    console.warn(`[clerk] couldn't read the signed-in user: ${res?.status ?? "network error"}`);
    throw new AppError(503, "login_unavailable", "Sign-in is having a problem – please try again in a moment");
  }
  const u = (await res.json()) as ClerkUser;
  const primary = u.email_addresses.find((e) => e.id === u.primary_email_address_id);
  // Only a confirmed address may open an existing account, otherwise anyone could claim someone else's.
  if (!primary || primary.verification?.status !== "verified") {
    throw new AppError(403, "email_unverified", "Please confirm your email address first");
  }
  const email = primary.email_address.toLowerCase();
  const name = [u.first_name, u.last_name].filter(Boolean).join(" ") || email.split("@")[0]!;
  return prisma.user.upsert({ where: { email }, update: { clerkUserId }, create: { email, name, clerkUserId } });
}
