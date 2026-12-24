import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { config } from "../../config.js";
import { ChatChannel } from "../../generated/prisma/enums.js";
import { audit } from "../../lib/audit.js";
import { encrypt, randomToken } from "../../lib/crypto.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { tenantContext } from "../../plugins/auth.js";
import { requireSubscription } from "../billing/access.js";
import { orderRef } from "../commerce/service.js";
import { connectWhatsApp, whatsappSignup } from "./connect.js";
import { handleIncoming, sendStaffMessage } from "./service.js";

const TenantParams = z.object({ tenantId: z.string() });
const ConvParams = TenantParams.extend({ conversationId: z.string() });

function customerLinks(conns: Array<{ channel: string; handle: string | null }>, whatsappNumber: string | null) {
  const wa = conns.find((c) => c.channel === "WHATSAPP")?.handle?.replace(/\D/g, "") || whatsappNumber;
  const ig = conns.find((c) => c.channel === "INSTAGRAM")?.handle?.replace(/^@/, "");
  return {
    whatsapp: wa ? `https://wa.me/${wa}?text=${encodeURIComponent("Menu")}` : null,
    instagram: ig ? `https://ig.me/m/${ig}` : null,
  };
}

export const chatRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", app.authenticate);

  /** Connected accounts + what to paste into Meta's webhook settings. Tokens are never returned. */
  app.get("/v1/tenants/:tenantId/chat/connections", { schema: { params: TenantParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    const conns = await prisma.chatConnection.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: { channel: "asc" } });
    return {
      connections: conns.map(({ accessTokenEnc: _t, pinEnc: _p, ...c }) => c),
      webhook: {
        url: `${config.API_PUBLIC_URL}/v1/webhooks/meta`,
        verifyTokenSet: Boolean(config.META_WEBHOOK_VERIFY_TOKEN),
        // Only a handshake word (requests are trusted by Meta's signature), shown to managers so they can paste it into Meta.
        verifyToken: ctx.role === "OWNER" || ctx.role === "MANAGER" ? config.META_WEBHOOK_VERIFY_TOKEN ?? null : null,
        appSecretSet: Boolean(config.META_APP_SECRET || config.INSTAGRAM_APP_SECRET),
      },
      links: customerLinks(conns, ctx.tenant.whatsappNumber),
      whatsappSignup: whatsappSignup(),
    };
  });

  app.put("/v1/tenants/:tenantId/chat/connections/:channel", {
    schema: {
      params: TenantParams.extend({ channel: z.enum(ChatChannel) }),
      body: z.object({
        externalId: z.string().trim().regex(/^\d{5,30}$/, "Paste the numeric ID from Meta"),
        handle: z.string().trim().max(60).nullable().optional(),
        accessToken: z.string().trim().min(20).max(1000).optional(),
        botEnabled: z.boolean().optional(),
      }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER", module: "SELL" });
    const { channel } = req.params;
    const b = req.body;
    const existing = await prisma.chatConnection.findUnique({ where: { tenantId_channel: { tenantId: ctx.tenant.id, channel } } });
    if (!existing && !b.accessToken) throw badRequest("Paste the access token from Meta");
    const taken = await prisma.chatConnection.findUnique({ where: { channel_externalId: { channel, externalId: b.externalId } } });
    if (taken && taken.tenantId !== ctx.tenant.id) throw badRequest("That account is already connected to another client");
    const data = {
      externalId: b.externalId, handle: b.handle ?? null, ...(existing && existing.externalId !== b.externalId ? { pageId: null } : {}), botEnabled: b.botEnabled ?? existing?.botEnabled ?? true,
      ...(b.accessToken ? { accessTokenEnc: encrypt(b.accessToken), lastError: null } : {}),
    };
    const conn = existing
      ? await prisma.chatConnection.update({ where: { id: existing.id }, data })
      : await prisma.chatConnection.create({ data: { ...data, accessTokenEnc: encrypt(b.accessToken!), tenantId: ctx.tenant.id, channel } });
    await audit({ action: "chat.connect", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "ChatConnection", entityId: conn.id, data: { channel } });
    const { accessTokenEnc: _t, pinEnc: _p, ...safe } = conn;
    return safe;
  });

  /** The customer finished WhatsApp's own pop-up: swap its one-time code for access and start listening for messages. */
  app.post("/v1/tenants/:tenantId/chat/whatsapp-signup", {
    config: { rateLimit: { max: 10, timeWindow: "10 minutes" } },
    schema: {
      params: TenantParams,
      body: z.object({
        code: z.string().min(10).max(2000), wabaId: z.string().regex(/^\d{5,30}$/),
        phoneNumberId: z.string().regex(/^\d{5,30}$/).optional(), usesBusinessApp: z.boolean().default(false),
      }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER", module: "SELL" });
    requireSubscription(ctx.tenant);
    const conn = await connectWhatsApp(ctx.tenant, req.body);
    await audit({ action: "chat.connect", tenantId: ctx.tenant.id, userId: ctx.userId, entity: "ChatConnection", entityId: conn.id, data: { channel: "WHATSAPP" } });
    return { handle: conn.handle };
  });

  app.patch("/v1/tenants/:tenantId/chat/connections/:channel", {
    schema: { params: TenantParams.extend({ channel: z.enum(ChatChannel) }), body: z.object({ botEnabled: z.boolean() }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    await prisma.chatConnection.updateMany({ where: { tenantId: ctx.tenant.id, channel: req.params.channel }, data: req.body });
    return req.body;
  });

  app.delete("/v1/tenants/:tenantId/chat/connections/:channel", {
    schema: { params: TenantParams.extend({ channel: z.enum(ChatChannel) }) },
  }, async (req, reply) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    await prisma.chatConnection.deleteMany({ where: { tenantId: ctx.tenant.id, channel: req.params.channel } });
    await audit({ action: "chat.disconnect", tenantId: ctx.tenant.id, userId: ctx.userId, data: { channel: req.params.channel } });
    return reply.status(204).send();
  });

  // ── Inbox ──
  app.get("/v1/tenants/:tenantId/chat/conversations", { schema: { params: TenantParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    const convs = await prisma.conversation.findMany({
      where: { tenantId: ctx.tenant.id, connectionId: { not: null } },
      orderBy: { lastMessageAt: "desc" }, take: 100,
      include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } },
    });
    const now = new Date();
    return convs.map(({ messages, state: _s, ...c }) => ({
      ...c, botPaused: Boolean(c.botPausedUntil && c.botPausedUntil > now), lastMessage: messages[0] ?? null,
    }));
  });

  app.get("/v1/tenants/:tenantId/chat/conversations/:conversationId", { schema: { params: ConvParams } }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId);
    const conv = await prisma.conversation.findFirst({
      where: { id: req.params.conversationId, tenantId: ctx.tenant.id },
      include: { messages: { orderBy: { createdAt: "asc" }, take: 300 } },
    });
    if (!conv) throw notFound("Conversation");
    if (conv.unread) await prisma.conversation.update({ where: { id: conv.id }, data: { unread: 0 } });
    const orders = await prisma.order.findMany({ where: { tenantId: ctx.tenant.id, conversationId: conv.id }, orderBy: { createdAt: "desc" } });
    const { state: _s, ...rest } = conv;
    return {
      ...rest, unread: 0, botPaused: Boolean(conv.botPausedUntil && conv.botPausedUntil > new Date()),
      orders: orders.map((o) => ({ id: o.id, ref: orderRef(o.id), amountMinor: o.amountMinor, currency: o.currency, stage: o.stage, createdAt: o.createdAt })),
    };
  });

  app.post("/v1/tenants/:tenantId/chat/conversations/:conversationId/messages", {
    schema: { params: ConvParams, body: z.object({ text: z.string().trim().min(1).max(4000) }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "APPROVER" });
    const conv = await prisma.conversation.findFirst({ where: { id: req.params.conversationId, tenantId: ctx.tenant.id } });
    if (!conv) throw notFound("Conversation");
    try {
      return await sendStaffMessage(conv.id, req.body.text);
    } catch (e) {
      throw badRequest(`Meta didn't accept the message: ${(e as Error).message}. WhatsApp only lets you reply within 24 hours of the customer's last message.`);
    }
  });

  /** Pause the assistant (a person is handling this chat) or hand back to it. */
  app.post("/v1/tenants/:tenantId/chat/conversations/:conversationId/bot", {
    schema: { params: ConvParams, body: z.object({ paused: z.boolean() }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "APPROVER" });
    const conv = await prisma.conversation.findFirst({ where: { id: req.params.conversationId, tenantId: ctx.tenant.id } });
    if (!conv) throw notFound("Conversation");
    const until = req.body.paused ? new Date(Date.now() + 7 * 24 * 3600_000) : null;
    await prisma.conversation.update({ where: { id: conv.id }, data: { botPausedUntil: until } });
    return { botPaused: req.body.paused };
  });

  /**
   * "Try the chat": talk to the ordering assistant from the portal, exactly as a customer would,
   * before Meta is connected. Orders it places are real (marked as test chats) so the kitchen screens can be checked too.
   */
  app.post("/v1/tenants/:tenantId/chat/try", {
    config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    schema: {
      params: TenantParams,
      body: z.object({
        channel: z.enum(ChatChannel).default("WHATSAPP"),
        session: z.string().regex(/^[a-zA-Z0-9_-]{4,40}$/).optional(),
        text: z.string().max(1000).optional(),
        choiceId: z.string().max(256).optional(),
        choiceTitle: z.string().max(100).optional(),
      }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER", module: "SELL" });
    const session = req.body.session ?? randomToken(9).replace(/[^a-zA-Z0-9]/g, "x");
    const res = await handleIncoming({
      tenant: ctx.tenant, channel: req.body.channel, connection: null, customerId: `try-${session}`,
      customerName: "Test Customer", customerPhone: req.body.channel === "WHATSAPP" ? "+447700900000" : null,
      text: req.body.text ?? null, choiceId: req.body.choiceId ?? null, choiceTitle: req.body.choiceTitle ?? null,
    });
    return { session, replies: res.replies, orderId: res.orderId ?? null, orderRef: res.orderId ? orderRef(res.orderId) : null };
  });
};
