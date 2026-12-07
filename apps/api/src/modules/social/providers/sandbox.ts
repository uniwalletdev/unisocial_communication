import { randomUUID } from "node:crypto";
import { config, sandboxEnabled } from "../../../config.js";
import { ProviderError, type SocialProvider } from "./types.js";

/**
 * A simulated social network. Lets you demo and test the full flow
 * (connect → schedule → publish → metrics) without real platform apps.
 * Put "#fail" in a caption to simulate a permanent failure, "#flaky" for a retryable one.
 */
export const sandboxProvider: SocialProvider = {
  platform: "SANDBOX",
  label: "Sandbox (demo network)",
  usesPkce: false,
  isConfigured: () => sandboxEnabled,
  authorizationUrl: ({ state, redirectUri }) =>
    `${config.API_PUBLIC_URL}/v1/oauth/sandbox/authorize?` + new URLSearchParams({ state, redirect_uri: redirectUri }),
  async exchangeCode({ code }) {
    const id = code.replace(/^sandbox-/, "");
    return [
      {
        platform: "SANDBOX",
        externalId: `sbx_${id}`,
        handle: `@demo_${id.slice(0, 6)}`,
        displayName: "Demo Brand (Sandbox)",
        tokens: { accessToken: `sbx-token-${id}`, refreshToken: `sbx-refresh-${id}`, expiresAt: new Date(Date.now() + 3600e3) },
      },
    ];
  },
  async refresh(refreshToken) {
    return { accessToken: refreshToken.replace("refresh", "token") + "-r", refreshToken, expiresAt: new Date(Date.now() + 3600e3) };
  },
  validate: () => null,
  async publish(_account, input) {
    if (input.caption.includes("#fail")) throw new ProviderError("Sandbox: simulated permanent failure");
    if (input.caption.includes("#flaky")) throw new ProviderError("Sandbox: simulated temporary outage", true);
    const id = randomUUID();
    return { externalPostId: id, url: `${config.WEB_PUBLIC_URL}/sandbox/posts/${id}` };
  },
  async fetchMetrics(_account, externalPostId) {
    // deterministic pseudo-metrics from the id so dashboards have data
    const seed = [...externalPostId].reduce((a, c) => a + c.charCodeAt(0), 0);
    const reach = 500 + (seed % 4500);
    return { impressions: Math.round(reach * 1.4), reach, likes: Math.round(reach * 0.06), comments: seed % 40, shares: seed % 25, saves: seed % 30 };
  },
};
