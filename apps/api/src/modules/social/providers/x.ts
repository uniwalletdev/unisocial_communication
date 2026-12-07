import { config } from "../../../config.js";
import { http, expiresIn, type SocialProvider, type OAuthTokens } from "./types.js";

// X (Twitter) API v2 with OAuth 2.0 PKCE. Text posts (links included); media upload can be added later.
const SCOPES = ["tweet.read", "tweet.write", "users.read", "offline.access"];
const basicAuth = () => "Basic " + Buffer.from(`${config.X_CLIENT_ID}:${config.X_CLIENT_SECRET}`).toString("base64");

function toTokens(d: any): OAuthTokens {
  return { accessToken: d.access_token, refreshToken: d.refresh_token, expiresAt: expiresIn(d.expires_in), scopes: d.scope?.split(" ") };
}

export const xProvider: SocialProvider = {
  platform: "X",
  label: "X (Twitter)",
  usesPkce: true,
  isConfigured: () => Boolean(config.X_CLIENT_ID && config.X_CLIENT_SECRET),
  authorizationUrl: ({ state, redirectUri, codeChallenge }) =>
    "https://x.com/i/oauth2/authorize?" +
    new URLSearchParams({
      response_type: "code", client_id: config.X_CLIENT_ID!, redirect_uri: redirectUri, scope: SCOPES.join(" "),
      state, code_challenge: codeChallenge!, code_challenge_method: "S256",
    }),
  async exchangeCode({ code, redirectUri, codeVerifier }) {
    const { data } = await http("https://api.x.com/2/oauth2/token", {
      method: "POST",
      headers: { Authorization: basicAuth() },
      form: { code, grant_type: "authorization_code", redirect_uri: redirectUri, code_verifier: codeVerifier! },
    });
    const tokens = toTokens(data);
    const me = await http<any>("https://api.x.com/2/users/me?user.fields=profile_image_url", {
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    });
    return [{
      platform: "X",
      externalId: me.data.data.id,
      handle: `@${me.data.data.username}`,
      displayName: me.data.data.name,
      avatarUrl: me.data.data.profile_image_url,
      tokens,
    }];
  },
  async refresh(refreshToken) {
    const { data } = await http("https://api.x.com/2/oauth2/token", {
      method: "POST",
      headers: { Authorization: basicAuth() },
      form: { refresh_token: refreshToken, grant_type: "refresh_token" },
    });
    return toTokens(data);
  },
  validate: () => null,
  async publish(acc, input) {
    const { data } = await http<any>("https://api.x.com/2/tweets", {
      method: "POST",
      headers: { Authorization: `Bearer ${acc.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: input.caption }),
    });
    const id = data.data.id;
    return { externalPostId: id, url: `https://x.com/i/web/status/${id}` };
  },
};
