import { Redis } from "ioredis";
import { config } from "../config.js";

/**
 * BullMQ requires maxRetriesPerRequest: null on its connections.
 * family: 0 resolves both IPv4 and IPv6 – needed for private networks that are
 * IPv6-only (e.g. Railway's redis.railway.internal).
 */
export function createRedis(): Redis {
  return new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, family: 0 });
}
