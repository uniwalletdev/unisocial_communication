import { config } from "../../../config.js";
import { http, expiresIn, type SocialProvider } from "./types.js";

// LinkedIn member posting (Sign In with LinkedIn + Share on LinkedIn products).
// Text + link posts; image/video upload can be added via the Images/Videos API.
const SCOPES = ["openid", "profile", "w_member_social"];
const VERSION = "202511";

export const linkedinProvider: SocialProvider = {
  platform: "LINKEDIN",
  label: "LinkedIn",
  usesPkce: false,
  isConfigured: () => Boolean(config.LINKEDIN_CLIENT_ID && config.LINKEDIN_CLIENT_SECRET),
  authorizationUrl: ({ state, redirectUri }) =>
    "https://www.linkedin.com/oauth/v2/authorization?" +
    new URLSearchParams({ response_type: "code", client_id: config.LINKEDIN_CLIENT_ID!, redirect_uri: redirectUri, state, scope: SCOPES.join(" ") }),
  async exchangeCode({ code, redirectUri }) {
    const { data } = await http("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      form: { grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: config.LINKEDIN_CLIENT_ID!, client_secret: config.LINKEDIN_CLIENT_SECRET! },
    });
    const me = await http<any>("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${data.access_token}` } });
    return [{
      platform: "LINKEDIN",
      externalId: me.data.sub,
      handle: me.data.name,
      displayName: me.data.name,
      avatarUrl: me.data.picture,
      tokens: { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: expiresIn(data.expires_in), scopes: SCOPES },
    }];
  },
  validate: () => null,
  async publish(acc, input) {
    const author = (acc.metadata["organizationUrn"] as string) ?? `urn:li:person:${acc.externalId}`;
    const { headers } = await http("https://api.linkedin.com/rest/posts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${acc.accessToken}`,
        "Content-Type": "application/json",
        "LinkedIn-Version": VERSION,
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify({
        author,
        commentary: input.caption,
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      }),
    });
    const id = headers.get("x-restli-id") ?? "";
    return { externalPostId: id, url: id ? `https://www.linkedin.com/feed/update/${id}` : undefined };
  },
};
