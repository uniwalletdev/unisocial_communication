import { config } from "../config.js";

/**
 * CORS_ORIGINS is a comma-separated list. Entries may use a wildcard, e.g.
 * "https://*.vercel.app" to allow Vercel preview deployments. Trailing slashes are ignored.
 */
export function corsOrigins(list: string): (string | RegExp)[] {
  return list
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean)
    .map((o) => (o.includes("*") ? new RegExp(`^${o.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[a-z0-9-]+")}$`, "i") : o));
}

/** True when a URL is on one of our own web addresses (the main one, or any that may call the API). */
export function isWebUrl(url: string): boolean {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return false;
  }
  if (origin === new URL(config.WEB_PUBLIC_URL).origin) return true;
  return corsOrigins(config.CORS_ORIGINS).some((o) => (typeof o === "string" ? o === origin : o.test(origin)));
}

/**
 * Web address to put in emailed links. Wildcard entries are never used here: anyone can host a page on
 * a shared domain like vercel.app, and a password reset link must not lead there.
 */
export function trustedWebOrigin(header: string | undefined): string {
  const exact = corsOrigins(config.CORS_ORIGINS).filter((o): o is string => typeof o === "string");
  return header && exact.includes(header) ? header : new URL(config.WEB_PUBLIC_URL).origin;
}
