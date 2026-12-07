import { Worker } from "bullmq";
import { prisma } from "./lib/prisma.js";
import { createRedis } from "./lib/redis.js";
import { runAutopilot } from "./modules/ai/service.js";
import { collectMetrics, processPublishJob, type PublishJobData } from "./modules/publishing/processor.js";
import { getMaintenanceQueue, MAINTENANCE_QUEUE, PUBLISH_QUEUE } from "./modules/publishing/queue.js";

/**
 * Background worker:
 *  - publish:     posts scheduled content to each platform (with retries)
 *  - maintenance: hourly metrics collection, autopilot top-ups every 6h
 * Scale horizontally by running more worker processes.
 */
const publishWorker = new Worker<PublishJobData>(PUBLISH_QUEUE, (job) => processPublishJob(job), {
  connection: createRedis(),
  concurrency: Number(process.env.PUBLISH_CONCURRENCY ?? 10),
});

const maintenanceWorker = new Worker(MAINTENANCE_QUEUE, async (job) => {
  if (job.name === "metrics") return collectMetrics();
  if (job.name === "autopilot") return runAutopilot();
}, { connection: createRedis(), concurrency: 1 });

const maintenance = getMaintenanceQueue();
await maintenance.upsertJobScheduler("metrics-hourly", { pattern: "0 * * * *" }, { name: "metrics" });
await maintenance.upsertJobScheduler("autopilot-6h", { pattern: "15 */6 * * *" }, { name: "autopilot" });

publishWorker.on("completed", (job) => console.log(`[publish] ${job.id} done`));
publishWorker.on("failed", (job, err) => console.warn(`[publish] ${job?.id} attempt ${job?.attemptsMade} failed: ${err.message}`));
maintenanceWorker.on("completed", (job, res) => console.log(`[maintenance] ${job.name}`, JSON.stringify(res)));

console.log("Worker started: publish + maintenance queues");

const shutdown = async () => {
  await Promise.all([publishWorker.close(), maintenanceWorker.close(), maintenance.close()]);
  await prisma.$disconnect();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
