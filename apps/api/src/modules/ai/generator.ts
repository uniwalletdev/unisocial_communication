import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { config } from "../../config.js";
import { AppError } from "../../lib/errors.js";
import { formatMoney } from "../../lib/money.js";
import { PLATFORM_RULES } from "../social/platform-rules.js";

const Platform = z.enum(["FACEBOOK", "INSTAGRAM", "TIKTOK", "YOUTUBE", "LINKEDIN", "X", "SANDBOX"]);

export const GeneratedPost = z.object({
  title: z.string().describe("Short internal title for the content calendar"),
  type: z.enum(["POST", "CAROUSEL", "REEL", "STORY"]),
  caption: z.string().describe("Main caption, written in the brand's voice, ending with a clear call to action"),
  hashtags: z.array(z.string()).describe("Relevant hashtags without spaces"),
  reelScript: z.string().nullable().describe("For REEL: hook (first 2s), scenes with on-screen text, CTA. Otherwise null"),
  mediaBrief: z.string().describe("What the image/video should show, so a designer or the client can shoot it"),
  dayOffset: z.number().int().describe("Days from today to post (0 = today)"),
  bestTimeLocal: z.string().describe("Suggested local posting time HH:MM (24h)"),
  productName: z.string().nullable().describe("Exact name of the product promoted, or null"),
  variants: z.array(z.object({ platform: Platform, caption: z.string(), hashtags: z.array(z.string()) }))
    .describe("Platform-specific rewrites that respect each platform's length and style"),
});

export const GeneratedPlan = z.object({ strategy: z.string(), posts: z.array(GeneratedPost) });
export type GeneratedPlan = z.infer<typeof GeneratedPlan>;

export interface GenerateRequest {
  brand: {
    name: string;
    industry?: string | null;
    country?: string | null;
    description?: string | null;
    audience?: string | null;
    toneOfVoice?: string | null;
    keywords: string[];
    bannedWords: string[];
    hashtags: string[];
    whatsapp: boolean;
  };
  products: { name: string; description?: string | null; priceMinor: number; currency: string }[];
  goal: string;
  count: number;
  platforms: (keyof typeof PLATFORM_RULES)[];
  types?: string[];
  notes?: string;
  topPerformers?: string[]; // captions of best posts so far, for the GROW loop
}

export interface ContentGenerator {
  generate(req: GenerateRequest): Promise<GeneratedPlan>;
}

const SYSTEM = `You are the content strategist and copywriter for a social-commerce growth agency.
You plan and write social posts that drive real traffic and sales for small and growing businesses.

Write like a skilled human social media manager for that specific brand and market:
- Match the brand's tone of voice and audience. Use local language, slang and references only where they fit the brand.
- Every post has one job (awareness, engagement or a sale) and a clear call to action. For sales posts, tell people how to buy: tap the link, or chat on WhatsApp when the brand uses it.
- Vary formats and angles across the plan: product spotlight, behind the scenes, customer problem/solution, social proof, education, offers. Don't repeat the same hook.
- Reels: a strong hook in the first two seconds, short scenes, on-screen text, CTA at the end.
- Respect each platform's style and limits in the variants. X is short and punchy, LinkedIn is professional, Instagram and TikTok are visual and casual.
- Never use the brand's banned words. Never invent prices, discounts, reviews, statistics or claims that aren't in the brief.`;

export class ClaudeContentGenerator implements ContentGenerator {
  private client = new Anthropic();

  async generate(req: GenerateRequest): Promise<GeneratedPlan> {
    const rules = req.platforms
      .map((p) => `- ${p}: max ${PLATFORM_RULES[p].captionLimit} characters, up to ${PLATFORM_RULES[p].maxHashtags} hashtags, formats ${PLATFORM_RULES[p].supports.join("/")}${PLATFORM_RULES[p].clickableLinks ? "" : ", links in captions are not clickable (say 'link in bio')"}`)
      .join("\n");
    const products = req.products.length
      ? req.products.map((p) => `- ${p.name} — ${formatMoney(p.priceMinor, p.currency)}${p.description ? `: ${p.description}` : ""}`).join("\n")
      : "(no specific products – focus on the brand)";

    const brief = `<brand>
Name: ${req.brand.name}
Industry: ${req.brand.industry ?? "n/a"}
Market/country: ${req.brand.country ?? "n/a"}
About: ${req.brand.description ?? "n/a"}
Audience: ${req.brand.audience ?? "n/a"}
Tone of voice: ${req.brand.toneOfVoice ?? "friendly and clear"}
Keywords: ${req.brand.keywords.join(", ") || "n/a"}
Brand hashtags: ${req.brand.hashtags.join(" ") || "n/a"}
Banned words: ${req.brand.bannedWords.join(", ") || "none"}
Sells via WhatsApp chat: ${req.brand.whatsapp ? "yes" : "no"}
</brand>

<products>
${products}
</products>

<platforms>
${rules}
</platforms>
${req.topPerformers?.length ? `\n<best_performing_posts>\n${req.topPerformers.map((c) => `- ${c.slice(0, 300)}`).join("\n")}\n</best_performing_posts>\nLearn from what worked, without copying.\n` : ""}
Goal: ${req.goal}
Number of posts: ${req.count}
${req.types?.length ? `Formats to use: ${req.types.join(", ")}` : ""}
${req.notes ? `Extra notes from the account manager: ${req.notes}` : ""}

Create the content plan. Spread posts over the coming days (dayOffset) at times this audience is active. Include a variant for every platform listed. Write the strategy in 2–3 sentences.`;

    let response;
    try {
      response = await this.client.beta.messages.parse({
        model: config.AI_MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: SYSTEM,
        output_config: { effort: "medium", format: betaZodOutputFormat(GeneratedPlan) },
        messages: [{ role: "user", content: brief }],
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) {
        throw new AppError(503, "ai_unavailable", "AI content is not configured (missing or invalid Anthropic credentials)");
      }
      if (e instanceof Anthropic.RateLimitError) throw new AppError(429, "ai_rate_limited", "AI is busy – try again in a minute");
      if (e instanceof Anthropic.APIError) throw new AppError(502, "ai_error", `AI request failed: ${e.message}`);
      throw e;
    }
    if (response.stop_reason === "refusal") {
      throw new AppError(422, "ai_refused", "The AI declined this brief. Adjust the goal or notes and try again.");
    }
    if (response.stop_reason === "max_tokens" || !response.parsed_output) {
      throw new AppError(502, "ai_incomplete", "The AI response was incomplete – try fewer posts at once");
    }
    return response.parsed_output;
  }
}

let generator: ContentGenerator | undefined;
export function getGenerator(): ContentGenerator {
  generator ??= new ClaudeContentGenerator();
  return generator;
}
/** Tests / alternative backends can replace the generator. */
export function setGenerator(g: ContentGenerator) {
  generator = g;
}
