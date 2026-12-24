import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { config } from "../../config.js";
import type { ChatChannel } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { handleIncoming, ownerRepliedElsewhere } from "./service.js";

type WaMessage = {
  from: string; id: string; type: string;
  text?: { body?: string };
  interactive?: { button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  button?: { payload?: string; text?: string };
};
type IgEvent = {
  sender?: { id: string }; recipient?: { id: string };
  message?: { mid?: string; text?: string; is_echo?: boolean; quick_reply?: { payload?: string }; attachments?: unknown[] };
  postback?: { mid?: string; payload?: string; title?: string };
};

function signatureOk(raw: Buffer, header: string) {
  const secrets = [config.META_APP_SECRET, config.INSTAGRAM_APP_SECRET].filter((s): s is string => Boolean(s));
  const sig = header.replace(/^sha256=/, "");
  return secrets.some((secret) => {
    const expected = createHmac("sha256", secret).update(raw).digest("hex");
    return sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  });
}

async function connectionFor(channel: ChatChannel, externalId: string) {
  const conn = await prisma.chatConnection.findUnique({ where: { channel_externalId: { channel, externalId } }, include: { tenant: true } });
  if (!conn || conn.tenant.status === "ARCHIVED" || conn.tenant.status === "PAUSED" || !conn.tenant.modules.includes("SELL")) return null;
  return conn;
}

/**
 * One webhook for WhatsApp Cloud API and Instagram messaging.
 * Set this up in the Meta app: Callback URL = {API}/v1/webhooks/meta, Verify token = META_WEBHOOK_VERIFY_TOKEN.
 */
export const chatWebhooks: FastifyPluginAsync = async (app) => {
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

  app.get("/v1/webhooks/meta", async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    if (q["hub.mode"] === "subscribe" && config.META_WEBHOOK_VERIFY_TOKEN && q["hub.verify_token"] === config.META_WEBHOOK_VERIFY_TOKEN) {
      return reply.type("text/plain").send(q["hub.challenge"] ?? "");
    }
    return reply.status(403).send();
  });

  app.post("/v1/webhooks/meta", { config: { rateLimit: { max: 1000, timeWindow: "1 minute" } } }, async (req, reply) => {
    const raw = req.body as Buffer;
    if (!Buffer.isBuffer(raw) || !signatureOk(raw, String(req.headers["x-hub-signature-256"] ?? ""))) return reply.status(401).send();
    let body: { object?: string; entry?: Array<Record<string, unknown>> };
    try { body = JSON.parse(raw.toString("utf8")); } catch { return reply.status(400).send(); }

    const jobs: Array<() => Promise<unknown>> = [];

    if (body.object === "whatsapp_business_account") {
      for (const entry of body.entry ?? []) {
        for (const change of (entry.changes as Array<{ value?: Record<string, unknown> }>) ?? []) {
          const v = change.value ?? {};
          const phoneNumberId = (v.metadata as { phone_number_id?: string } | undefined)?.phone_number_id;
          const contacts = (v.contacts as Array<{ wa_id: string; profile?: { name?: string } }>) ?? [];
          for (const echo of (v.message_echoes as Array<WaMessage & { to?: string }>) ?? []) {
            if (!phoneNumberId || !echo.to) continue;
            jobs.push(async () => {
              const conn = await connectionFor("WHATSAPP", phoneNumberId);
              if (conn) await ownerRepliedElsewhere(conn, echo.to!, echo.text?.body ?? "(attachment)", `wa:${echo.id}`);
            });
          }
          for (const msg of (v.messages as WaMessage[]) ?? []) {
            if (!phoneNumberId) continue;
            const pick = msg.interactive?.button_reply ?? msg.interactive?.list_reply;
            jobs.push(async () => {
              const conn = await connectionFor("WHATSAPP", phoneNumberId);
              if (!conn) return;
              await handleIncoming({
                tenant: conn.tenant, channel: "WHATSAPP", connection: conn, customerId: msg.from,
                customerName: contacts.find((c) => c.wa_id === msg.from)?.profile?.name ?? null,
                customerPhone: `+${msg.from}`,
                text: msg.text?.body ?? msg.button?.text ?? null,
                choiceId: pick?.id ?? msg.button?.payload ?? null,
                choiceTitle: pick?.title ?? null,
                externalId: `wa:${msg.id}`,
              });
            });
          }
        }
      }
    } else if (body.object === "instagram") {
      for (const entry of body.entry ?? []) {
        const accountId = String(entry.id ?? "");
        for (const ev of (entry.messaging as IgEvent[]) ?? []) {
          const sender = ev.sender?.id;
          if (!sender || sender === accountId || ev.message?.is_echo) continue; // our own replies echo back
          if (!ev.message && !ev.postback) continue; // reads, reactions, typing
          const mid = ev.message?.mid ?? ev.postback?.mid;
          jobs.push(async () => {
            const conn = await connectionFor("INSTAGRAM", ev.recipient?.id ?? accountId);
            if (!conn) return;
            await handleIncoming({
              tenant: conn.tenant, channel: "INSTAGRAM", connection: conn, customerId: sender,
              text: ev.message?.text ?? null,
              choiceId: ev.message?.quick_reply?.payload ?? ev.postback?.payload ?? null,
              choiceTitle: ev.postback?.title ?? (ev.message?.quick_reply ? ev.message.text ?? null : null),
              externalId: mid ? `ig:${mid}` : null,
            });
          });
        }
      }
    }

    // Always 200 once the signature is good: a failure in one chat must not make Meta retry the whole batch forever.
    for (const job of jobs) await job().catch((err) => req.log.error({ err }, "chat message failed"));
    return reply.status(200).send({ ok: true });
  });
};
