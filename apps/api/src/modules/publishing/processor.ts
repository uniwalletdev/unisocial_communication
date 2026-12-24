import { UnrecoverableError, type Job } from "bullmq";
import { config } from "../../config.js";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { hasAccess } from "../billing/access.js";
import { refreshContentStatus, trackedLinkFor } from "../content/service.js";
import { composeCaption } from "../social/platform-rules.js";
import { getProvider } from "../social/providers/index.js";
import { ProviderError } from "../social/providers/types.js";
import { getCredentials, markExpired } from "../social/service.js";

export interface PublishJobData {
  publishJobId: string;
}

export const trackedUrl = (code: string) => `${config.API_PUBLIC_URL}/l/${code}`;

/**
 * Publish one content item to one social account.
 * Retryable platform errors are re-thrown so BullMQ retries with backoff;
 * permanent errors fail the job immediately with a readable message.
 */
export async function processPublishJob(job: Pick<Job<PublishJobData>, "data" | "attemptsMade" | "opts">) {
  const pj = await prisma.publishJob.findUnique({
    where: { id: job.data.publishJobId },
    include: { contentItem: { include: { variants: true } }, socialAccount: { include: { tenant: true } } },
  });
  if (!pj || pj.status === "CANCELLED" || pj.status === "PUBLISHED") return { skipped: true };

  const { contentItem: item, socialAccount: account } = pj;
  await prisma.publishJob.update({ where: { id: pj.id }, data: { status: "PUBLISHING", attempts: { increment: 1 } } });
  await refreshContentStatus(item.id);

  try {
    if (!hasAccess(account.tenant)) throw new ProviderError("Not posted because the subscription has ended");
    if (account.status !== "CONNECTED") {
      throw new ProviderError(`Account ${account.handle} is ${account.status} – reconnect it`, false, account.status === "EXPIRED");
    }
    const variant = item.variants.find((v) => v.platform === account.platform);
    const link = item.productId ? trackedUrl((await trackedLinkFor(pj.tenantId, item.id, item.productId, account.platform)).code) : undefined;
    const caption = composeCaption(account.platform, variant?.caption ?? item.caption, variant?.hashtags.length ? variant.hashtags : item.hashtags, link);

    const creds = await getCredentials(account);
    const result = await getProvider(account.platform).publish(creds, {
      type: item.type, title: item.title, caption, mediaUrls: item.mediaUrls,
    });

    await prisma.publishJob.update({
      where: { id: pj.id },
      data: { status: "PUBLISHED", externalPostId: result.externalPostId, externalUrl: result.url ?? null, publishedAt: new Date(), error: null },
    });
    await refreshContentStatus(item.id);
    await audit({ action: "publish.success", tenantId: pj.tenantId, entity: "PublishJob", entityId: pj.id, data: { platform: account.platform, url: result.url ?? null } });
    return result;
  } catch (e) {
    const err = e instanceof ProviderError ? e : new ProviderError((e as Error).message ?? String(e), true);
    const maxAttempts = job.opts.attempts ?? 1;
    const finalAttempt = !err.retryable || job.attemptsMade + 1 >= maxAttempts;
    if (err.authExpired) await markExpired(account.id, err.message);
    await prisma.publishJob.update({
      where: { id: pj.id },
      data: { status: finalAttempt ? "FAILED" : "QUEUED", error: err.message },
    });
    await refreshContentStatus(item.id);
    if (finalAttempt) {
      await audit({ action: "publish.failed", tenantId: pj.tenantId, entity: "PublishJob", entityId: pj.id, data: { platform: account.platform, error: err.message } });
      throw new UnrecoverableError(err.message);
    }
    throw err; // retry with backoff
  }
}

/** Pull fresh metrics for posts published in the last 14 days. */
export async function collectMetrics() {
  const since = new Date(Date.now() - 14 * 24 * 3600 * 1000);
  const jobs = await prisma.publishJob.findMany({
    where: { status: "PUBLISHED", publishedAt: { gte: since }, externalPostId: { not: null } },
    include: { socialAccount: true },
  });
  let collected = 0;
  for (const pj of jobs) {
    const provider = getProvider(pj.socialAccount.platform);
    if (!provider.fetchMetrics || pj.socialAccount.status !== "CONNECTED") continue;
    try {
      const creds = await getCredentials(pj.socialAccount);
      const m = await provider.fetchMetrics(creds, pj.externalPostId!);
      await prisma.postMetric.create({ data: { publishJobId: pj.id, ...m } });
      collected++;
    } catch {
      /* best effort – next run will try again */
    }
  }
  return { collected };
}
