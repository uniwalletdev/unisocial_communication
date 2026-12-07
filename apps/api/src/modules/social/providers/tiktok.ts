import { config } from "../../../config.js";
import { http, expiresIn, isVideoUrl, type SocialProvider, type OAuthTokens } from "./types.js";

// TikTok Login Kit + Content Posting API (Direct Post, PULL_FROM_URL).
// Note: until TikTok audits your app, posts are restricted to SELF_ONLY visibility,
// and PULL_FROM_URL requires the media domain to be verified in the developer portal.
const API = "https://open.tiktokapis.com/v2";
const SCOPES = ["user.info.basic", "video.publish", "video.list"];

function toTokens(d: any): OAuthTokens {
  return {
    accessToken: d.access_token,
    refreshToken: d.refresh_token,
    expiresAt: expiresIn(d.expires_in),
    scopes: typeof d.scope === "string" ? d.scope.split(",") : SCOPES,
  };
}

export const tiktokProvider: SocialProvider = {
  platform: "TIKTOK",
  label: "TikTok",
  usesPkce: false,
  isConfigured: () => Boolean(config.TIKTOK_CLIENT_KEY && config.TIKTOK_CLIENT_SECRET),
  authorizationUrl: ({ state, redirectUri }) =>
    "https://www.tiktok.com/v2/auth/authorize/?" +
    new URLSearchParams({ client_key: config.TIKTOK_CLIENT_KEY!, scope: SCOPES.join(","), response_type: "code", redirect_uri: redirectUri, state }),
  async exchangeCode({ code, redirectUri }) {
    const { data } = await http(`${API}/oauth/token/`, {
      method: "POST",
      form: { client_key: config.TIKTOK_CLIENT_KEY!, client_secret: config.TIKTOK_CLIENT_SECRET!, code, grant_type: "authorization_code", redirect_uri: redirectUri },
    });
    const tokens = toTokens(data);
    const me = await http<any>(`${API}/user/info/?fields=open_id,display_name,avatar_url,username`, {
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    });
    const u = me.data.data?.user ?? {};
    return [{
      platform: "TIKTOK",
      externalId: u.open_id ?? data.open_id,
      handle: u.username ? `@${u.username}` : u.display_name ?? "TikTok account",
      displayName: u.display_name,
      avatarUrl: u.avatar_url,
      tokens,
    }];
  },
  async refresh(refreshToken) {
    const { data } = await http(`${API}/oauth/token/`, {
      method: "POST",
      form: { client_key: config.TIKTOK_CLIENT_KEY!, client_secret: config.TIKTOK_CLIENT_SECRET!, grant_type: "refresh_token", refresh_token: refreshToken },
    });
    return toTokens(data);
  },
  validate(input) {
    if (!input.mediaUrls.some(isVideoUrl)) return "TikTok needs a video (mp4/mov/webm)";
    return null;
  },
  async publish(acc, input) {
    const video = input.mediaUrls.find(isVideoUrl)!;
    const { data } = await http<any>(`${API}/post/publish/video/init/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${acc.accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({
        post_info: {
          title: input.caption.slice(0, 2200),
          privacy_level: (acc.metadata["privacyLevel"] as string) ?? "PUBLIC_TO_EVERYONE",
          disable_comment: false,
          disable_duet: false,
          disable_stitch: false,
        },
        source_info: { source: "PULL_FROM_URL", video_url: video },
      }),
    });
    // TikTok processes asynchronously; the publish_id is tracked until a post id is available.
    return { externalPostId: data.data.publish_id };
  },
};
