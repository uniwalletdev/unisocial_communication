import { config } from "../../../config.js";
import { safeDownload } from "../../../lib/safe-download.js";
import { http, expiresIn, isVideoUrl, ProviderError, type SocialProvider, type OAuthTokens } from "./types.js";

// YouTube Data API v3 – Shorts/videos via resumable upload.
const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];

function toTokens(d: any, prevRefresh?: string): OAuthTokens {
  return { accessToken: d.access_token, refreshToken: d.refresh_token ?? prevRefresh, expiresAt: expiresIn(d.expires_in), scopes: d.scope?.split(" ") };
}

export const youtubeProvider: SocialProvider = {
  platform: "YOUTUBE",
  label: "YouTube",
  usesPkce: false,
  isConfigured: () => Boolean(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET),
  authorizationUrl: ({ state, redirectUri }) =>
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: config.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri, response_type: "code",
      scope: SCOPES.join(" "), access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
    }),
  async exchangeCode({ code, redirectUri }) {
    const { data } = await http("https://oauth2.googleapis.com/token", {
      method: "POST",
      form: { code, client_id: config.GOOGLE_CLIENT_ID!, client_secret: config.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri, grant_type: "authorization_code" },
    });
    const tokens = toTokens(data);
    const ch = await http<any>("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    });
    return (ch.data.items ?? []).map((c: any) => ({
      platform: "YOUTUBE" as const,
      externalId: c.id,
      handle: c.snippet?.customUrl ?? c.snippet?.title,
      displayName: c.snippet?.title,
      avatarUrl: c.snippet?.thumbnails?.default?.url,
      tokens,
    }));
  },
  async refresh(refreshToken) {
    const { data } = await http("https://oauth2.googleapis.com/token", {
      method: "POST",
      form: { client_id: config.GOOGLE_CLIENT_ID!, client_secret: config.GOOGLE_CLIENT_SECRET!, refresh_token: refreshToken, grant_type: "refresh_token" },
    });
    return toTokens(data, refreshToken);
  },
  validate(input) {
    if (!input.mediaUrls.some(isVideoUrl)) return "YouTube needs a video (mp4/mov/webm)";
    return null;
  },
  async publish(acc, input) {
    const videoUrl = input.mediaUrls.find(isVideoUrl)!;
    const src = await safeDownload(videoUrl, { maxBytes: 256 * 1024 * 1024 }).catch((e: Error) => {
      throw new ProviderError(`Could not download video: ${e.message}`);
    });
    if (src.status !== 200) throw new ProviderError(`Could not download video (${src.status})`, src.status >= 500);
    const bytes = new Uint8Array(src.body);
    const isShort = input.type === "REEL";
    const title = (input.title + (isShort ? " #Shorts" : "")).slice(0, 100);
    const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${acc.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": src.contentType ?? "video/mp4",
        "X-Upload-Content-Length": String(bytes.length),
      },
      body: JSON.stringify({ snippet: { title, description: input.caption.slice(0, 5000) }, status: { privacyStatus: "public", selfDeclaredMadeForKids: false } }),
    });
    if (!init.ok) throw new ProviderError(`YouTube upload init failed: ${init.status} ${await init.text()}`, init.status >= 500, init.status === 401, init.status);
    const location = init.headers.get("location");
    if (!location) throw new ProviderError("YouTube did not return an upload URL", true);
    const { data } = await http<{ id: string }>(location, { method: "PUT", headers: { "Content-Type": "video/*" }, body: bytes });
    return { externalPostId: data.id, url: isShort ? `https://youtube.com/shorts/${data.id}` : `https://youtu.be/${data.id}` };
  },
  async fetchMetrics(acc, postId) {
    const { data } = await http<any>(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${postId}`, {
      headers: { Authorization: `Bearer ${acc.accessToken}` },
    });
    const s = data.items?.[0]?.statistics ?? {};
    return { videoViews: Number(s.viewCount ?? 0), likes: Number(s.likeCount ?? 0), comments: Number(s.commentCount ?? 0) };
  },
};
