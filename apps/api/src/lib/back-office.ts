import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";

const MIN_LENGTH = 12;

/** The owner's back office login, kept in Railway as ADMIN_EMAIL and ADMIN_PASSWORD. */
export function ownerLogin(): { email: string; password: string } | null {
  const email = config.ADMIN_EMAIL?.toLowerCase();
  const password = config.ADMIN_PASSWORD;
  return email && password && password.length >= MIN_LENGTH ? { email, password } : null;
}

export function ownerLoginProblem(): string | null {
  if (!config.ADMIN_EMAIL && !config.ADMIN_PASSWORD) return null;
  if (!config.ADMIN_EMAIL || !config.ADMIN_PASSWORD) return "Set both ADMIN_EMAIL and ADMIN_PASSWORD in Railway";
  return config.ADMIN_PASSWORD.length < MIN_LENGTH ? `ADMIN_PASSWORD in Railway must be at least ${MIN_LENGTH} characters` : null;
}

const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

export function ownerLoginMatches(email: string, password: string): boolean {
  const o = ownerLogin();
  if (!o) return false;
  const [e, p] = [same(email.toLowerCase(), o.email), same(password, o.password)];
  return e && p;
}

/** Goes inside the owner's session, so changing either value in Railway signs every old session out. */
export function ownerStamp(): string | null {
  const o = ownerLogin();
  return o && createHmac("sha256", config.JWT_SECRET).update(`${o.email}\n${o.password}`).digest("base64url").slice(0, 22);
}
