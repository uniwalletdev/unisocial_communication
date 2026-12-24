import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ClaudeContentGenerator, createGenerator, DeepSeekContentGenerator, FallbackContentGenerator,
  type ContentGenerator, type GenerateRequest,
} from "../src/modules/ai/generator.js";

const req: GenerateRequest = {
  brand: { name: "Ade Foods", keywords: [], bannedWords: [], hashtags: [], whatsapp: true },
  products: [], goal: "Drive sales", count: 1, platforms: ["INSTAGRAM"],
};
const plan = {
  strategy: "Lead with the bestseller.",
  posts: [{
    title: "Jollof", type: "POST", caption: "Order now", hashtags: ["jollof"], reelScript: null, mediaBrief: "A plate",
    dayOffset: 0, bestTimeLocal: "18:30", productName: null,
    variants: [{ platform: "INSTAGRAM", caption: "Order now", hashtags: [] }],
  }],
};
const reply = (content: string, finish_reason = "stop") =>
  new Response(JSON.stringify({ choices: [{ finish_reason, message: { content } }] }), { status: 200 });

afterEach(() => vi.restoreAllMocks());

describe("DeepSeek generator", () => {
  it("sends the brief in JSON mode and returns the validated plan", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(reply(JSON.stringify(plan)));
    expect(await new DeepSeekContentGenerator("k").generate(req)).toEqual(plan);
    const [url, init] = f.mock.calls[0]!;
    const body = JSON.parse(String(init!.body));
    expect(url).toBe("https://api.deepseek.com/chat/completions");
    expect(body).toMatchObject({ model: "deepseek-flash", response_format: { type: "json_object" }, thinking: { type: "disabled" } });
    expect(body.messages[1].content).toContain("Ade Foods");
  });

  it.each([
    ["bad key", () => new Response("{}", { status: 401 }), "ai_unavailable"],
    ["no balance", () => new Response("{}", { status: 402 }), "ai_unavailable"],
    ["blank JSON-mode reply", () => reply("   "), "ai_incomplete"],
    ["wrong shape", () => reply('{"posts":[]}'), "ai_incomplete"],
    ["cut off", () => reply(JSON.stringify(plan), "length"), "ai_incomplete"],
    ["filtered", () => reply("", "content_filter"), "ai_refused"],
  ])("rejects cleanly: %s", async (_name, res, code) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(res());
    await expect(new DeepSeekContentGenerator("k").generate(req)).rejects.toMatchObject({ code });
  });
});

describe("main and backup", () => {
  const ok = { generate: vi.fn(async () => plan) } as unknown as ContentGenerator;

  it("uses Claude's answer when DeepSeek is down", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    expect(await new FallbackContentGenerator(new DeepSeekContentGenerator("k"), ok).generate(req)).toEqual(plan);
    expect(ok.generate).toHaveBeenCalledWith(req);
  });

  it("doesn't call the backup when the main AI works", async () => {
    const backup = { generate: vi.fn() } as unknown as ContentGenerator;
    await new FallbackContentGenerator(ok, backup).generate(req);
    expect(backup.generate).not.toHaveBeenCalled();
  });

  it("picks the AI from the keys that are set", () => {
    expect(createGenerator({ anthropic: "a" })).toBeInstanceOf(ClaudeContentGenerator);
    expect(createGenerator({ deepseek: "d" })).toBeInstanceOf(DeepSeekContentGenerator);
    expect(createGenerator({ deepseek: "d", anthropic: "a" })).toBeInstanceOf(FallbackContentGenerator);
  });
});
