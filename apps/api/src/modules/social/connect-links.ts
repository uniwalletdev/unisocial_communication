import { createHash } from "node:crypto";
import { randomToken } from "../../lib/crypto.js";
import { getRedis } from "../publishing/queue.js";

/**
 * Links a client can open to connect their own social accounts without a UniSocial login.
 * Each client has at most one working link; a new one replaces the old one.
 * Only a hash of the token is stored, and Redis removes it when it expires.
 */
export const CONNECT_LINK_DAYS = 7;
const TTL_SECONDS = CONNECT_LINK_DAYS * 24 * 3600;

export interface ConnectLink {
  tenantId: string;
  /** Who made the link – recorded in the audit log when an account is connected. */
  userId: string;
  /** Web address the link was made on, so the client comes back to the same site. */
  origin: string;
}

const linkKey = (hash: string) => `connect-link:${hash}`;
const tenantKey = (tenantId: string) => `connect-link-tenant:${tenantId}`;
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createConnectLink(link: ConnectLink) {
  const token = randomToken(32);
  const hash = hashOf(token);
  const redis = getRedis();
  const previous = await redis.set(tenantKey(link.tenantId), hash, "EX", TTL_SECONDS, "GET");
  if (previous) await redis.del(linkKey(previous));
  await redis.set(linkKey(hash), JSON.stringify(link), "EX", TTL_SECONDS);
  return { token, expiresAt: new Date(Date.now() + TTL_SECONDS * 1000) };
}

export async function findConnectLink(token: string): Promise<ConnectLink | null> {
  const raw = await getRedis().get(linkKey(hashOf(token)));
  return raw ? (JSON.parse(raw) as ConnectLink) : null;
}

export async function revokeConnectLink(tenantId: string) {
  const redis = getRedis();
  const hash = await redis.getdel(tenantKey(tenantId));
  if (hash) await redis.del(linkKey(hash));
}
