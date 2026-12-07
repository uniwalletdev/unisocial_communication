import type { SocialPlatform } from "../../../generated/prisma/client.js";
import { badRequest } from "../../../lib/errors.js";
import { facebookProvider, instagramProvider } from "./meta.js";
import { linkedinProvider } from "./linkedin.js";
import { sandboxProvider } from "./sandbox.js";
import { tiktokProvider } from "./tiktok.js";
import type { SocialProvider } from "./types.js";
import { xProvider } from "./x.js";
import { youtubeProvider } from "./youtube.js";

const registry: Record<SocialPlatform, SocialProvider> = {
  FACEBOOK: facebookProvider,
  INSTAGRAM: instagramProvider,
  TIKTOK: tiktokProvider,
  YOUTUBE: youtubeProvider,
  LINKEDIN: linkedinProvider,
  X: xProvider,
  SANDBOX: sandboxProvider,
};

/** Tests can swap a provider (e.g. to simulate a platform). */
export function setProvider(platform: SocialPlatform, provider: SocialProvider) {
  registry[platform] = provider;
}

export function getProvider(platform: SocialPlatform): SocialProvider {
  return registry[platform];
}

export function requireConfiguredProvider(platform: SocialPlatform): SocialProvider {
  const p = registry[platform];
  if (!p.isConfigured()) throw badRequest(`${p.label} is not configured on this platform yet`);
  return p;
}

export function listProviders() {
  return Object.values(registry).map((p) => ({ platform: p.platform, label: p.label, configured: p.isConfigured() }));
}
