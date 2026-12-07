import type { ContentType, SocialPlatform } from "../../generated/prisma/client.js";

export interface PlatformRules {
  captionLimit: number;
  maxHashtags: number;
  requiresMedia: boolean;
  videoOnly: boolean;
  supports: ContentType[];
  /** Whether a link in the caption is clickable on this platform. */
  clickableLinks: boolean;
}

export const PLATFORM_RULES: Record<SocialPlatform, PlatformRules> = {
  FACEBOOK: { captionLimit: 63206, maxHashtags: 5, requiresMedia: false, videoOnly: false, supports: ["POST", "CAROUSEL", "REEL", "VIDEO", "STORY"], clickableLinks: true },
  INSTAGRAM: { captionLimit: 2200, maxHashtags: 30, requiresMedia: true, videoOnly: false, supports: ["POST", "CAROUSEL", "REEL", "STORY"], clickableLinks: false },
  TIKTOK: { captionLimit: 2200, maxHashtags: 10, requiresMedia: true, videoOnly: true, supports: ["REEL", "VIDEO"], clickableLinks: false },
  YOUTUBE: { captionLimit: 5000, maxHashtags: 15, requiresMedia: true, videoOnly: true, supports: ["REEL", "VIDEO"], clickableLinks: true },
  LINKEDIN: { captionLimit: 3000, maxHashtags: 5, requiresMedia: false, videoOnly: false, supports: ["POST", "VIDEO"], clickableLinks: true },
  X: { captionLimit: 280, maxHashtags: 3, requiresMedia: false, videoOnly: false, supports: ["POST", "VIDEO"], clickableLinks: true },
  SANDBOX: { captionLimit: 5000, maxHashtags: 30, requiresMedia: false, videoOnly: false, supports: ["POST", "CAROUSEL", "REEL", "STORY", "VIDEO"], clickableLinks: true },
};

/**
 * Build the final caption for a platform: caption + link (or "link in bio" CTA) + hashtags,
 * trimmed to the platform's limit. Links are never cut off.
 */
export function composeCaption(platform: SocialPlatform, caption: string, hashtags: string[], link?: string): string {
  const rules = PLATFORM_RULES[platform];
  const tags = hashtags
    .map((h) => (h.startsWith("#") ? h : `#${h}`).replace(/\s+/g, ""))
    .slice(0, rules.maxHashtags);
  const linkLine = link ? (rules.clickableLinks ? link : "🔗 Link in bio") : "";
  const tail = [linkLine, tags.join(" ")].filter(Boolean).join("\n\n");
  const budget = rules.captionLimit - (tail ? tail.length + 2 : 0);
  let body = caption.trim();
  if (body.length > budget) body = body.slice(0, Math.max(0, budget - 1)).trimEnd() + "…";
  return [body, tail].filter(Boolean).join("\n\n");
}
