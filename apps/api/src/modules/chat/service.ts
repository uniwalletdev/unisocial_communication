import type { ChatChannel, ChatConnection, Prisma, Tenant } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { runBot, type Choice, type Reply } from "./bot.js";
import { chatTransport } from "./channels.js";

/** How long the assistant stays quiet after a customer asks for a person or staff reply. */
export const HANDOFF_HOURS = 12;

const pauseUntil = () => new Date(Date.now() + HANDOFF_HOURS * 3600_000);

export type IncomingMessage = {
  tenant: Tenant;
  channel: ChatChannel;
  connection: ChatConnection | null; // null = "Try the chat" in the portal
  customerId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  text?: string | null;
  choiceId?: string | null;
  choiceTitle?: string | null;
  externalId?: string | null;
};

async function lastBotChoices(conversationId: string): Promise<Choice[]> {
  const m = await prisma.chatMessage.findFirst({ where: { conversationId, author: "BOT" }, orderBy: { createdAt: "desc" } });
  return Array.isArray(m?.choices) ? (m.choices as Choice[]) : [];
}

async function deliver(conn: ChatConnection | null, to: string, reply: Reply) {
  if (!conn) return;
  try {
    await chatTransport().send(conn, to, reply);
    if (conn.lastError) await prisma.chatConnection.update({ where: { id: conn.id }, data: { lastError: null } });
  } catch (e) {
    await prisma.chatConnection.update({ where: { id: conn.id }, data: { lastError: String((e as Error).message).slice(0, 500) } });
    throw e;
  }
}

/** A customer message arrived: save it, let the assistant answer (unless a person has taken over), send the answers. */
export async function handleIncoming(m: IncomingMessage): Promise<{ replies: Reply[]; conversationId: string; orderId?: string }> {
  if (m.externalId && (await prisma.chatMessage.findUnique({ where: { externalId: m.externalId } }))) {
    return { replies: [], conversationId: "" }; // Meta retried a message we already handled
  }
  let conv = await prisma.conversation.findUnique({ where: { tenantId_channel_customerId: { tenantId: m.tenant.id, channel: m.channel, customerId: m.customerId } } });
  if (!conv) {
    let name = m.customerName ?? null;
    if (!name && m.connection) {
      const p = await chatTransport().profile(m.connection, m.customerId).catch(() => null);
      name = p?.name || (p?.username ? `@${p.username}` : null);
    }
    conv = await prisma.conversation.create({
      data: { tenantId: m.tenant.id, channel: m.channel, connectionId: m.connection?.id, customerId: m.customerId, customerName: name, customerPhone: m.customerPhone ?? null },
    });
  }
  conv = await prisma.conversation.update({
    where: { id: conv.id },
    data: {
      lastMessageAt: new Date(), unread: { increment: 1 },
      ...(m.customerName && m.customerName !== conv.customerName ? { customerName: m.customerName } : {}),
      ...(m.customerPhone && !conv.customerPhone ? { customerPhone: m.customerPhone } : {}),
      ...(m.connection && conv.connectionId !== m.connection.id ? { connectionId: m.connection.id } : {}),
    },
  });
  const shown = m.choiceTitle ?? m.text ?? "";
  try {
    await prisma.chatMessage.create({ data: { conversationId: conv.id, author: "CUSTOMER", text: shown || "(attachment)", externalId: m.externalId ?? null } });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { replies: [], conversationId: conv.id }; // same message processed concurrently
    throw e;
  }

  if (m.connection && !m.connection.botEnabled) return { replies: [], conversationId: conv.id };
  if (conv.botPausedUntil && conv.botPausedUntil > new Date()) {
    if (!/^(menu|order|start)$/i.test((m.text ?? "").trim())) return { replies: [], conversationId: conv.id };
    await prisma.conversation.update({ where: { id: conv.id }, data: { botPausedUntil: null } });
  }

  const result = await runBot(m.tenant, conv, conv.state, { text: m.text, choiceId: m.choiceId }, await lastBotChoices(conv.id));
  await prisma.conversation.update({
    where: { id: conv.id },
    data: { state: result.state as unknown as Prisma.InputJsonValue, ...(result.handoff ? { botPausedUntil: pauseUntil() } : {}) },
  });
  for (const reply of result.replies) {
    await prisma.chatMessage.create({ data: { conversationId: conv.id, author: "BOT", text: reply.text, choices: (reply.choices ?? undefined) as Prisma.InputJsonValue | undefined } });
    await deliver(m.connection, m.customerId, reply);
  }
  return { replies: result.replies, conversationId: conv.id, orderId: result.orderId };
}

/** The owner answered from the WhatsApp app on their own phone: keep a copy and let them carry on without the assistant. */
export async function ownerRepliedElsewhere(conn: ChatConnection, customerId: string, text: string, externalId: string) {
  if (await prisma.chatMessage.findUnique({ where: { externalId } })) return;
  const quiet = { connectionId: conn.id, botPausedUntil: pauseUntil(), lastMessageAt: new Date(), unread: 0 };
  const conv = await prisma.conversation.upsert({
    where: { tenantId_channel_customerId: { tenantId: conn.tenantId, channel: conn.channel, customerId } },
    update: quiet,
    create: { tenantId: conn.tenantId, channel: conn.channel, customerId, customerPhone: conn.channel === "WHATSAPP" ? `+${customerId}` : null, ...quiet },
  });
  await prisma.chatMessage.create({ data: { conversationId: conv.id, author: "STAFF", text, externalId } });
}

/** Staff typed a reply in the portal inbox. The assistant steps back so it doesn't talk over them. */
export async function sendStaffMessage(conversationId: string, text: string) {
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, include: { connection: true } });
  await deliver(conv.connection, conv.customerId, { text });
  const msg = await prisma.chatMessage.create({ data: { conversationId, author: "STAFF", text } });
  await prisma.conversation.update({ where: { id: conversationId }, data: { botPausedUntil: pauseUntil(), lastMessageAt: new Date(), unread: 0 } });
  return msg;
}
