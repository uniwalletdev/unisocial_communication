import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { config } from "../../config.js";
import { AppError } from "../../lib/errors.js";

const failed = (why: string) => new AppError(502, "ai_error", why);

async function deepseek<T>(schema: z.ZodType<T>, system: string, user: string): Promise<T> {
  const res = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.DEEPSEEK_API_KEY}` },
    body: JSON.stringify({
      model: config.DEEPSEEK_MODEL, max_tokens: 12000, thinking: { type: "disabled" }, response_format: { type: "json_object" },
      messages: [
        { role: "system", content: `${system}\n\nReply with a single JSON object and nothing else. It must match this JSON Schema exactly:\n${JSON.stringify(z.toJSONSchema(schema))}` },
        { role: "user", content: user },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw failed(`HTTP ${res.status}`);
  const choice = ((await res.json()) as { choices?: { finish_reason?: string; message?: { content?: string } }[] }).choices?.[0];
  if (choice?.finish_reason !== "stop") throw failed("incomplete reply");
  return schema.parse(JSON.parse(choice.message?.content ?? ""));
}

async function claude<T>(schema: z.ZodType<T>, system: string, user: string): Promise<T> {
  const res = await new Anthropic().beta.messages.parse({
    model: config.AI_MODEL, max_tokens: 12000, system, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(schema) }, messages: [{ role: "user", content: user }],
  });
  if (res.stop_reason !== "end_turn" || !res.parsed_output) throw failed("incomplete reply");
  return res.parsed_output as T;
}

export type Ask = <T>(schema: z.ZodType<T>, system: string, user: string) => Promise<T>;

/** A short question to the main AI, then the backup, with the answer checked against a shape. */
const askBoth: Ask = async (schema, system, user) => {
  for (const [on, run] of [[config.DEEPSEEK_API_KEY, deepseek], [config.ANTHROPIC_API_KEY, claude]] as const) {
    if (!on) continue;
    try { return await run(schema, system, user); } catch (e) { console.warn(`[ai] helper failed: ${(e as Error).message.slice(0, 300)}`); }
  }
  throw new AppError(503, "ai_unavailable", "The AI helper isn't available right now. Please try again, or fill this in yourself.");
};
let ask: Ask = askBoth;
export const getAsk = () => ask;
/** Tests replace the AI. */
export const setAsk = (a: Ask | null) => { ask = a ?? askBoth; };
