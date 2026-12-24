/**
 * Sending chat messages through Meta:
 *  - WhatsApp Cloud API: buttons (≤3 choices) or a list (≤10 choices).
 *  - Instagram messaging (Instagram Login API): text + quick replies (≤13).
 * Tests replace the transport with setChatTransport().
 */
import { config } from "../../config.js";
import type { ChatConnection } from "../../generated/prisma/client.js";
import { decrypt } from "../../lib/crypto.js";
import type { Choice, Reply } from "./bot.js";

export interface ChatTransport {
  send(conn: ChatConnection, to: string, reply: Reply): Promise<void>;
  /** Best-effort customer name (Instagram doesn't put it in the webhook). */
  profile(conn: ChatConnection, userId: string): Promise<{ name?: string; username?: string } | null>;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** WhatsApp uses *bold*; Instagram shows the asterisks, so strip them there. */
const plain = (s: string) => s.replace(/\*([^*\n]+)\*/g, "$1");

export function whatsappPayload(to: string, reply: Reply) {
  const choices = reply.choices ?? [];
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to };
  if (choices.length === 0) return { ...base, type: "text", text: { body: cut(reply.text, 4096), preview_url: false } };
  const body = { text: cut(reply.text, 1024) };
  if (choices.length <= 3 && choices.every((c) => !c.description)) {
    return {
      ...base, type: "interactive",
      interactive: { type: "button", body, action: { buttons: choices.map((c) => ({ type: "reply", reply: { id: cut(c.id, 256), title: cut(c.title, 20) } })) } },
    };
  }
  return {
    ...base, type: "interactive",
    interactive: {
      type: "list", body,
      action: {
        button: "Choose",
        sections: [{ title: "Options", rows: choices.slice(0, 10).map((c) => ({ id: cut(c.id, 200), title: cut(c.title, 24), ...(c.description ? { description: cut(c.description, 72) } : {}) })) }],
      },
    },
  };
}

export function instagramPayload(to: string, reply: Reply) {
  const choices = (reply.choices ?? []).slice(0, 13);
  // Quick replies can't carry descriptions, so list them in the text with numbers.
  const described = choices.some((c) => c.description);
  const text = described
    ? `${plain(reply.text)}\n\n${choices.map((c: Choice, i) => `${i + 1}. ${plain(c.title)}${c.description ? ` – ${c.description}` : ""}`).join("\n")}`
    : plain(reply.text);
  return {
    recipient: { id: to },
    message: {
      text: cut(text, 1000),
      ...(choices.length ? { quick_replies: choices.map((c) => ({ content_type: "text", title: cut(plain(c.title), 20), payload: c.id })) } : {}),
    },
  };
}

async function post(url: string, token: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(err?.error?.message ?? `Meta returned ${res.status}`);
  }
}

export const metaTransport: ChatTransport = {
  async send(conn, to, reply) {
    const token = decrypt(conn.accessTokenEnc);
    const v = config.META_GRAPH_VERSION;
    if (conn.channel === "WHATSAPP") return post(`https://graph.facebook.com/${v}/${conn.externalId}/messages`, token, whatsappPayload(to, reply));
    if (conn.pageId) return post(`https://graph.facebook.com/${v}/${conn.pageId}/messages`, token, instagramPayload(to, reply));
    return post(`https://graph.instagram.com/${v}/${conn.externalId}/messages`, token, instagramPayload(to, reply));
  },
  async profile(conn, userId) {
    if (conn.channel !== "INSTAGRAM") return null;
    const token = decrypt(conn.accessTokenEnc);
    const res = await fetch(`https://${conn.pageId ? "graph.facebook.com" : "graph.instagram.com"}/${config.META_GRAPH_VERSION}/${userId}?fields=name,username`, { headers: { authorization: `Bearer ${token}` } });
    return res.ok ? ((await res.json()) as { name?: string; username?: string }) : null;
  },
};

let transport: ChatTransport = metaTransport;
export const chatTransport = () => transport;
export function setChatTransport(t: ChatTransport | null) {
  transport = t ?? metaTransport;
}
