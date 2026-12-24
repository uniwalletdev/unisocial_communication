import type { SocialAccount } from "../../generated/prisma/client.js";
import { decrypt, encrypt } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { accountLimit } from "../billing/access.js";
import { getProvider } from "./providers/index.js";
import { ProviderError, type AccountCredentials, type ConnectedProfile } from "./providers/types.js";

const REFRESH_WINDOW_MS = 5 * 60 * 1000;

/** Decrypted credentials for an account, refreshing the token first if it is about to expire. */
export async function getCredentials(account: SocialAccount): Promise<AccountCredentials> {
  let accessToken = decrypt(account.accessTokenEnc);
  const expiring = account.tokenExpiresAt && account.tokenExpiresAt.getTime() - Date.now() < REFRESH_WINDOW_MS;
  if (expiring) {
    const provider = getProvider(account.platform);
    if (!provider.refresh || !account.refreshTokenEnc) {
      await markExpired(account.id, "Access token expired – please reconnect");
      throw new ProviderError("Access token expired – please reconnect", false, true);
    }
    try {
      const tokens = await provider.refresh(decrypt(account.refreshTokenEnc));
      accessToken = tokens.accessToken;
      await prisma.socialAccount.update({
        where: { id: account.id },
        data: {
          accessTokenEnc: encrypt(tokens.accessToken),
          refreshTokenEnc: tokens.refreshToken ? encrypt(tokens.refreshToken) : account.refreshTokenEnc,
          tokenExpiresAt: tokens.expiresAt ?? null,
          status: "CONNECTED",
          lastError: null,
        },
      });
    } catch (e) {
      const err = e as ProviderError;
      if (!err.retryable) await markExpired(account.id, `Token refresh failed: ${err.message}`);
      throw err instanceof ProviderError ? err : new ProviderError(String(e), true);
    }
  }
  return {
    externalId: account.externalId,
    accessToken,
    metadata: (account.metadata as Record<string, unknown> | null) ?? {},
  };
}

export async function markExpired(accountId: string, error: string) {
  await prisma.socialAccount.update({ where: { id: accountId }, data: { status: "EXPIRED", lastError: error } });
}

export async function upsertConnectedProfiles(tenantId: string, profiles: ConnectedProfile[]) {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  const existing = await prisma.socialAccount.findMany({ where: { tenantId }, select: { platform: true, externalId: true } });
  const known = new Set(existing.map((a) => `${a.platform}:${a.externalId}`));
  const added = profiles.filter((p) => !known.has(`${p.platform}:${p.externalId}`)).length;
  const limit = accountLimit(tenant);
  if (added && known.size + added > limit) {
    throw new Error(`your plan allows ${limit} social accounts and you have ${known.size}. Pick fewer when you approve, disconnect one, or choose a bigger plan.`);
  }
  const saved = [];
  for (const p of profiles) {
    const data = {
      handle: p.handle,
      displayName: p.displayName ?? null,
      avatarUrl: p.avatarUrl ?? null,
      accessTokenEnc: encrypt(p.tokens.accessToken),
      refreshTokenEnc: p.tokens.refreshToken ? encrypt(p.tokens.refreshToken) : null,
      tokenExpiresAt: p.tokens.expiresAt ?? null,
      scopes: p.tokens.scopes ?? [],
      status: "CONNECTED" as const,
      lastError: null,
      metadata: (p.metadata ?? {}) as object,
    };
    saved.push(
      await prisma.socialAccount.upsert({
        where: { tenantId_platform_externalId: { tenantId, platform: p.platform, externalId: p.externalId } },
        create: { tenantId, platform: p.platform, externalId: p.externalId, ...data },
        update: data,
      }),
    );
  }
  return saved;
}

/** Strip secrets before returning an account to clients. */
export function publicAccount(a: SocialAccount) {
  const { accessTokenEnc: _a, refreshTokenEnc: _r, ...rest } = a;
  return rest;
}
