import { randomInt } from "node:crypto";
import { config } from "../../config.js";
import type { ChatConnection, Tenant } from "../../generated/prisma/client.js";
import { encrypt } from "../../lib/crypto.js";
import { badRequest, conflict } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { http, ProviderError, type ConnectedProfile } from "../social/providers/types.js";

const graph = () => `https://graph.facebook.com/${config.META_GRAPH_VERSION}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** What the browser needs to open WhatsApp's own sign-up pop-up. All of it is public. Null until it's set up. */
export function whatsappSignup() {
  const { META_APP_ID: appId, META_APP_SECRET: secret, META_WHATSAPP_CONFIG_ID: configId, META_WEBHOOK_VERIFY_TOKEN: hook } = config;
  return appId && secret && configId && hook ? { appId, configId, version: config.META_GRAPH_VERSION } : null;
}

export interface WhatsAppSignup { code: string; wabaId: string; phoneNumberId?: string; usesBusinessApp: boolean }

export async function connectWhatsApp(tenant: Tenant, input: WhatsAppSignup): Promise<ChatConnection> {
  if (!whatsappSignup()) throw badRequest("WhatsApp isn't ready to connect yet");
  try {
    const { data: auth } = await http<{ access_token: string }>(`${graph()}/oauth/access_token?` +
      new URLSearchParams({ client_id: config.META_APP_ID!, client_secret: config.META_APP_SECRET!, code: input.code }));
    const token = auth.access_token;
    // Read with the customer's own access, so nobody can claim a number by sending us someone else's ID.
    const { data: numbers } = await http<{ data: { id: string; display_phone_number: string }[] }>(
      `${graph()}/${input.wabaId}/phone_numbers?fields=id,display_phone_number`, { headers: bearer(token) });
    const phone = input.phoneNumberId ? numbers.data.find((n) => n.id === input.phoneNumberId) : numbers.data.length === 1 ? numbers.data[0] : undefined;
    if (!phone) throw badRequest("We couldn't tell which WhatsApp number to use. Please try connecting again.");

    const where = { channel_externalId: { channel: "WHATSAPP" as const, externalId: phone.id } };
    const taken = await prisma.chatConnection.findUnique({ where });
    if (taken && taken.tenantId !== tenant.id) throw conflict("That WhatsApp number is already connected to another business");

    // Numbers already used in the WhatsApp Business app are registered; new ones need it doing once.
    const pin = input.usesBusinessApp ? null : String(randomInt(0, 1_000_000)).padStart(6, "0");
    if (pin) {
      await http(`${graph()}/${phone.id}/register`, {
        method: "POST", headers: { ...bearer(token), "Content-Type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", pin }),
      });
    }
    await http(`${graph()}/${input.wabaId}/subscribed_apps`, { method: "POST", headers: bearer(token) });

    const data = { externalId: phone.id, handle: phone.display_phone_number, accessTokenEnc: encrypt(token), pinEnc: pin && encrypt(pin), lastError: null };
    const conn = await prisma.chatConnection.upsert({
      where: { tenantId_channel: { tenantId: tenant.id, channel: "WHATSAPP" } },
      create: { tenantId: tenant.id, channel: "WHATSAPP", ...data }, update: data,
    });
    await prisma.tenant.update({ where: { id: tenant.id }, data: { whatsappNumber: phone.display_phone_number.replace(/\D/g, "") } });
    return conn;
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    console.warn(`[whatsapp] sign-up failed for ${tenant.id}: ${e.message}`);
    throw badRequest("WhatsApp didn't finish connecting. Please try again.");
  }
}

/** Instagram messages arrive through the linked Facebook Page, so the same approval can answer them too. */
export async function connectInstagramChat(tenantId: string, profiles: ConnectedProfile[]) {
  const instagram = profiles.filter((p) => p.platform === "INSTAGRAM" && p.metadata?.pageId);
  if (!config.META_WEBHOOK_VERIFY_TOKEN || !instagram.length) return;
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  if (!tenant.modules.includes("SELL")) return;
  const current = await prisma.chatConnection.findUnique({ where: { tenantId_channel: { tenantId, channel: "INSTAGRAM" } } });
  // Keep the account that already answers messages; otherwise use the first one approved.
  const p = current ? instagram.find((x) => x.externalId === current.externalId) : instagram[0];
  if (!p) return;
  const taken = await prisma.chatConnection.findUnique({ where: { channel_externalId: { channel: "INSTAGRAM", externalId: p.externalId } } });
  if (taken && taken.tenantId !== tenantId) return;
  const pageId = String(p.metadata!.pageId);
  await http(`${graph()}/${pageId}/subscribed_apps`, { method: "POST", form: { subscribed_fields: "messages,messaging_postbacks", access_token: p.tokens.accessToken } });
  const data = { externalId: p.externalId, handle: p.handle, pageId, accessTokenEnc: encrypt(p.tokens.accessToken), lastError: null };
  await prisma.chatConnection.upsert({
    where: { tenantId_channel: { tenantId, channel: "INSTAGRAM" } },
    create: { tenantId, channel: "INSTAGRAM", ...data }, update: data,
  });
}
