import { createHash } from "node:crypto";
import { getRedis } from "../modules/publishing/queue.js";
import { randomToken } from "./crypto.js";

/** Links that work once and expire (invites, email confirmation, password reset). Only a hash of the token is stored. */
const key = (kind: string, token: string) => `one-time:${kind}:${createHash("sha256").update(token).digest("hex")}`;

export async function createOneTimeLink<T>(kind: string, data: T, ttlSeconds: number) {
  const token = randomToken(32);
  await getRedis().set(key(kind, token), JSON.stringify(data), "EX", ttlSeconds);
  return token;
}

/** Look without using it up. */
export async function peekOneTimeLink<T>(kind: string, token: string): Promise<T | null> {
  const raw = await getRedis().get(key(kind, token));
  return raw ? (JSON.parse(raw) as T) : null;
}

/** Use it up. Two people opening the same link at once can't both succeed. */
export async function takeOneTimeLink<T>(kind: string, token: string): Promise<T | null> {
  const raw = await getRedis().getdel(key(kind, token));
  return raw ? (JSON.parse(raw) as T) : null;
}
