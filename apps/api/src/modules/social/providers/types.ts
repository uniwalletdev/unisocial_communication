import type { ContentType, SocialPlatform } from "../../../generated/prisma/client.js";

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  scopes?: string[];
}

/** One connectable account (a page, IG business account, channel, profile...). */
export interface ConnectedProfile {
  platform: SocialPlatform;
  externalId: string;
  handle: string;
  displayName?: string;
  avatarUrl?: string;
  tokens: OAuthTokens;
  metadata?: Record<string, unknown>;
}

export interface AccountCredentials {
  externalId: string;
  accessToken: string;
  metadata: Record<string, unknown>;
}

export interface PublishInput {
  type: ContentType;
  title: string;
  caption: string; // final caption incl. hashtags and tracked link
  mediaUrls: string[];
}

export interface PublishResult {
  externalPostId: string;
  url?: string;
}

export interface MetricsSnapshot {
  impressions?: number;
  reach?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saves?: number;
  videoViews?: number;
}

export interface SocialProvider {
  platform: SocialPlatform;
  label: string;
  usesPkce: boolean;
  isConfigured(): boolean;
  authorizationUrl(p: { state: string; redirectUri: string; codeChallenge?: string }): string;
  /** Exchange an OAuth code for one or more connectable accounts. */
  exchangeCode(p: { code: string; redirectUri: string; codeVerifier?: string }): Promise<ConnectedProfile[]>;
  refresh?(refreshToken: string): Promise<OAuthTokens>;
  /** Return an error message if this content can't be posted to this platform. */
  validate(input: PublishInput): string | null;
  publish(account: AccountCredentials, input: PublishInput): Promise<PublishResult>;
  fetchMetrics?(account: AccountCredentials, externalPostId: string): Promise<MetricsSnapshot>;
}

/**
 * Errors from a platform API. `retryable` drives queue retries;
 * `authExpired` marks the connection EXPIRED so the client is asked to reconnect.
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    public retryable = false,
    public authExpired = false,
    public status?: number,
  ) {
    super(message);
  }
}

export async function http<T = any>(url: string, init: RequestInit & { form?: Record<string, string> } = {}): Promise<{ data: T; headers: Headers }> {
  const { form, ...rest } = init;
  const reqInit: RequestInit = { ...rest };
  if (form) {
    reqInit.body = new URLSearchParams(form);
    reqInit.headers = { "Content-Type": "application/x-www-form-urlencoded", ...(rest.headers ?? {}) };
  }
  let res: Response;
  try {
    res = await fetch(url, { ...reqInit, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new ProviderError(`Network error calling ${new URL(url).host}: ${(e as Error).message}`, true);
  }
  const text = await res.text();
  let data: any = text;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    const msg =
      data?.error?.message ?? data?.error_description ?? data?.detail ?? data?.message ??
      (typeof data === "string" ? data.slice(0, 300) : JSON.stringify(data).slice(0, 300));
    throw new ProviderError(
      `${new URL(url).host} ${res.status}: ${msg}`,
      res.status === 429 || res.status >= 500,
      res.status === 401,
      res.status,
    );
  }
  return { data: data as T, headers: res.headers };
}

export function expiresIn(seconds?: number | string): Date | undefined {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? new Date(Date.now() + n * 1000) : undefined;
}

export function isVideoUrl(url: string): boolean {
  return /\.(mp4|mov|m4v|webm)(\?|$)/i.test(url);
}
