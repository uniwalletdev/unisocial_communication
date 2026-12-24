import { config } from "../../../config.js";
import { http, expiresIn, isVideoUrl, ProviderError, type ConnectedProfile, type SocialProvider, type AccountCredentials } from "./types.js";

// Facebook Pages + Instagram (professional accounts linked to a Page) via the Graph API.
const GRAPH = "https://graph.facebook.com/v23.0";
const SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_insights",
  "business_management",
];
/** Also asked for when chat ordering is set up, so Instagram messages work from the same approval. */
const CHAT_SCOPES = ["instagram_manage_messages", "pages_manage_metadata", "pages_messaging"];
const scopes = () => (config.META_WEBHOOK_VERIFY_TOKEN ? [...SCOPES, ...CHAT_SCOPES] : SCOPES);

const configured = () => Boolean(config.META_APP_ID && config.META_APP_SECRET);

function authorizationUrl({ state, redirectUri }: { state: string; redirectUri: string }) {
  return "https://www.facebook.com/v23.0/dialog/oauth?" +
    new URLSearchParams({
      client_id: config.META_APP_ID!, redirect_uri: redirectUri, state, response_type: "code",
      ...(config.META_LOGIN_CONFIG_ID ? { config_id: config.META_LOGIN_CONFIG_ID, override_default_response_type: "true" } : { scope: scopes().join(",") }),
    });
}

interface PageInfo {
  id: string;
  name: string;
  access_token: string;
  picture?: { data?: { url?: string } };
  instagram_business_account?: { id: string; username?: string; name?: string; profile_picture_url?: string };
}

/** code → long-lived user token → pages (page tokens from a long-lived user token don't expire). */
async function loadPages(code: string, redirectUri: string): Promise<PageInfo[]> {
  const short = await http<{ access_token: string }>(`${GRAPH}/oauth/access_token?` +
    new URLSearchParams({ client_id: config.META_APP_ID!, client_secret: config.META_APP_SECRET!, redirect_uri: redirectUri, code }));
  const long = await http<{ access_token: string }>(`${GRAPH}/oauth/access_token?` +
    new URLSearchParams({ grant_type: "fb_exchange_token", client_id: config.META_APP_ID!, client_secret: config.META_APP_SECRET!, fb_exchange_token: short.data.access_token }));
  const pages = await http<{ data: PageInfo[] }>(`${GRAPH}/me/accounts?` +
    new URLSearchParams({
      access_token: long.data.access_token,
      fields: "id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}",
      limit: "100",
    }));
  return pages.data.data;
}

/** One approval connects both: each Page, and the Instagram account linked to it. */
async function pagesAndInstagram({ code, redirectUri }: { code: string; redirectUri: string }): Promise<ConnectedProfile[]> {
  return (await loadPages(code, redirectUri)).flatMap((p) => {
    const tokens = { accessToken: p.access_token, scopes: scopes() };
    const out: ConnectedProfile[] = [{
      platform: "FACEBOOK", externalId: p.id, handle: p.name, displayName: p.name, avatarUrl: p.picture?.data?.url, tokens,
    }];
    const ig = p.instagram_business_account;
    if (ig) {
      out.push({
        platform: "INSTAGRAM", externalId: ig.id, handle: ig.username ? `@${ig.username}` : ig.id, displayName: ig.name ?? ig.username,
        avatarUrl: ig.profile_picture_url, tokens, metadata: { pageId: p.id, pageName: p.name },
      });
    }
    return out;
  });
}

export const facebookProvider: SocialProvider = {
  platform: "FACEBOOK",
  label: "Facebook Page",
  usesPkce: false,
  isConfigured: configured,
  authorizationUrl,
  exchangeCode: pagesAndInstagram,
  validate: () => null,
  async publish(acc, input) {
    const media = input.mediaUrls[0];
    let res;
    if (media && (isVideoUrl(media) || input.type === "REEL" || input.type === "VIDEO")) {
      res = await http<{ id: string }>(`${GRAPH}/${acc.externalId}/videos`, {
        method: "POST", form: { access_token: acc.accessToken, file_url: media, description: input.caption, title: input.title },
      });
    } else if (media) {
      res = await http<{ id: string; post_id?: string }>(`${GRAPH}/${acc.externalId}/photos`, {
        method: "POST", form: { access_token: acc.accessToken, url: media, caption: input.caption },
      });
    } else {
      res = await http<{ id: string }>(`${GRAPH}/${acc.externalId}/feed`, {
        method: "POST", form: { access_token: acc.accessToken, message: input.caption },
      });
    }
    const id = (res.data as { post_id?: string }).post_id ?? res.data.id;
    return { externalPostId: id, url: `https://www.facebook.com/${id}` };
  },
  async fetchMetrics(acc, postId) {
    const { data } = await http<any>(`${GRAPH}/${postId}?` +
      new URLSearchParams({ access_token: acc.accessToken, fields: "reactions.summary(true),comments.summary(true),shares" }));
    return {
      likes: data.reactions?.summary?.total_count ?? 0,
      comments: data.comments?.summary?.total_count ?? 0,
      shares: data.shares?.count ?? 0,
    };
  },
};

async function waitForContainer(acc: AccountCredentials, containerId: string) {
  for (let i = 0; i < 30; i++) {
    const { data } = await http<{ status_code: string }>(`${GRAPH}/${containerId}?` +
      new URLSearchParams({ access_token: acc.accessToken, fields: "status_code" }));
    if (data.status_code === "FINISHED") return;
    if (data.status_code === "ERROR" || data.status_code === "EXPIRED") {
      throw new ProviderError(`Instagram could not process the media (${data.status_code})`);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new ProviderError("Instagram media processing timed out", true);
}

export const instagramProvider: SocialProvider = {
  platform: "INSTAGRAM",
  label: "Instagram",
  usesPkce: false,
  isConfigured: configured,
  authorizationUrl,
  exchangeCode: pagesAndInstagram,
  validate(input) {
    if (input.mediaUrls.length === 0) return "Instagram posts need at least one image or video";
    return null;
  },
  async publish(acc, input) {
    const base = `${GRAPH}/${acc.externalId}`;
    const token = acc.accessToken;
    const mediaParams = (url: string, extra: Record<string, string> = {}) =>
      isVideoUrl(url) ? { media_type: "REELS", video_url: url, ...extra } : { image_url: url, ...extra };

    let creationId: string;
    if (input.mediaUrls.length > 1) {
      const children: string[] = [];
      for (const url of input.mediaUrls.slice(0, 10)) {
        const params: Record<string, string> = isVideoUrl(url) ? { media_type: "VIDEO", video_url: url } : { image_url: url };
        const { data } = await http<{ id: string }>(`${base}/media`, { method: "POST", form: { access_token: token, is_carousel_item: "true", ...params } });
        if (isVideoUrl(url)) await waitForContainer(acc, data.id);
        children.push(data.id);
      }
      const { data } = await http<{ id: string }>(`${base}/media`, {
        method: "POST", form: { access_token: token, media_type: "CAROUSEL", children: children.join(","), caption: input.caption },
      });
      creationId = data.id;
    } else {
      const url = input.mediaUrls[0]!;
      const extra: Record<string, string> = input.type === "STORY" ? { media_type: "STORIES" } : { caption: input.caption };
      const params = input.type === "STORY"
        ? { ...(isVideoUrl(url) ? { video_url: url } : { image_url: url }), ...extra }
        : mediaParams(url, extra);
      const { data } = await http<{ id: string }>(`${base}/media`, { method: "POST", form: { access_token: token, ...params } });
      creationId = data.id;
    }
    if (input.mediaUrls.some(isVideoUrl)) await waitForContainer(acc, creationId);
    const { data } = await http<{ id: string }>(`${base}/media_publish`, { method: "POST", form: { access_token: token, creation_id: creationId } });
    const link = await http<{ permalink?: string }>(`${GRAPH}/${data.id}?` + new URLSearchParams({ access_token: token, fields: "permalink" }))
      .then((r) => r.data.permalink)
      .catch(() => undefined);
    return { externalPostId: data.id, url: link };
  },
  async fetchMetrics(acc, postId) {
    const { data } = await http<any>(`${GRAPH}/${postId}?` +
      new URLSearchParams({ access_token: acc.accessToken, fields: "like_count,comments_count" }));
    return { likes: data.like_count ?? 0, comments: data.comments_count ?? 0 };
  },
};

