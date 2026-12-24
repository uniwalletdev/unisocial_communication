import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { createRedis } from "../../lib/redis.js";

export const PUBLISH_QUEUE = "publish";
export const MAINTENANCE_QUEUE = "maintenance";

export const PUBLISH_JOB_OPTS = {
  attempts: 5,
  backoff: { type: "exponential" as const, delay: 30_000 },
  removeOnComplete: { age: 7 * 24 * 3600 },
  removeOnFail: { age: 30 * 24 * 3600 },
};

let publishQueue: Queue | undefined;
let maintenanceQueue: Queue | undefined;
let sharedRedis: Redis | undefined;
// BullMQ never closes a connection it was handed, so we track and close them ourselves.
const connections: Redis[] = [];
const connect = () => {
  const c = createRedis();
  connections.push(c);
  return c;
};

export function getPublishQueue() {
  publishQueue ??= new Queue(PUBLISH_QUEUE, { connection: connect() });
  return publishQueue;
}

export function getMaintenanceQueue() {
  maintenanceQueue ??= new Queue(MAINTENANCE_QUEUE, { connection: connect() });
  return maintenanceQueue;
}

/** Plain Redis connection for small short-lived records (e.g. connect links). */
export function getRedis() {
  sharedRedis ??= connect();
  return sharedRedis;
}

/** Queue (or re-queue) a publish job to run at its scheduled time. */
export async function enqueuePublish(publishJobId: string, scheduledAt: Date) {
  const q = getPublishQueue();
  const existing = await q.getJob(publishJobId);
  if (existing) await existing.remove().catch(() => undefined);
  await q.add("publish", { publishJobId }, {
    ...PUBLISH_JOB_OPTS,
    jobId: publishJobId,
    delay: Math.max(0, scheduledAt.getTime() - Date.now()),
  });
}

export async function dequeuePublish(publishJobId: string) {
  const job = await getPublishQueue().getJob(publishJobId);
  if (job) await job.remove().catch(() => undefined);
}

export async function closeQueues() {
  await Promise.all([publishQueue?.close(), maintenanceQueue?.close()]);
  await Promise.all(connections.splice(0).map((c) => c.quit().catch(() => c.disconnect())));
  publishQueue = maintenanceQueue = undefined;
  sharedRedis = undefined;
}
