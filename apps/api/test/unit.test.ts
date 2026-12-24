import { parseDay } from "../src/modules/chat/bot.js";
import { normalizePhone } from "../src/modules/tenants/routes.js";
import { describe, expect, it } from "vitest";
import { composeCaption } from "../src/modules/social/platform-rules.js";
import { zonedTime } from "../src/modules/ai/service.js";
import { decrypt, encrypt } from "../src/lib/crypto.js";

describe("composeCaption", () => {
  it("keeps X posts within 280 chars without cutting the link", () => {
    const link = "http://api.test/l/abc1234";
    const out = composeCaption("X", "a".repeat(400), ["one", "two", "three", "four"], link);
    expect(out.length).toBeLessThanOrEqual(280);
    expect(out).toContain(link);
    expect(out).toContain("#one #two #three");
    expect(out).not.toContain("#four");
  });

  it("uses a link-in-bio CTA where links aren't clickable", () => {
    const out = composeCaption("INSTAGRAM", "New drop!", ["#fashion"], "http://api.test/l/x");
    expect(out).toContain("Link in bio");
    expect(out).not.toContain("http://api.test/l/x");
  });
});

describe("zonedTime", () => {
  it("converts local posting time in a timezone to UTC", () => {
    const d = zonedTime(1, "18:30", "Africa/Lagos"); // UTC+1, no DST
    expect(d.getUTCHours()).toBe(17);
    expect(d.getUTCMinutes()).toBe(30);
  });
});

describe("crypto", () => {
  it("round-trips and detects tampering", () => {
    const c = encrypt("secret-token");
    expect(decrypt(c)).toBe("secret-token");
    const parts = c.split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => decrypt(parts.join(":"))).toThrow();
  });
});

describe("deployment config", () => {
  it("allows exact and wildcard CORS origins, ignoring trailing slashes", async () => {
    const { corsOrigins } = await import("../src/lib/origins.js");
    const [exact, wildcard] = corsOrigins("https://app.example.com/, https://*.vercel.app");
    expect(exact).toBe("https://app.example.com");
    expect(wildcard).toBeInstanceOf(RegExp);
    expect((wildcard as RegExp).test("https://unisocial-git-main-team.vercel.app")).toBe(true);
    expect((wildcard as RegExp).test("https://evil.com/.vercel.app")).toBe(false);
    expect((wildcard as RegExp).test("https://a.b.vercel.app")).toBe(false);
  });

  it("normalises public URLs missing a scheme or with a trailing slash", async () => {
    const { PublicUrl } = await import("../src/config.js");
    const schema = PublicUrl("http://localhost:4000");
    expect(schema.parse("myapi.up.railway.app/")).toBe("https://myapi.up.railway.app");
    expect(schema.parse("https://app.example.com//")).toBe("https://app.example.com");
    expect(schema.parse(undefined)).toBe("http://localhost:4000");
    expect(() => schema.parse("not a url at all")).toThrow();
  });
});

describe("chat assistant reads dates the way UK customers type them", () => {
  const today = "2026-12-09";
  it.each([
    ["24/12", "2026-12-24"], ["24/12/2026", "2026-12-24"], ["24.12.26", "2026-12-24"], ["24 Dec", "2026-12-24"],
    ["24th December", "2026-12-24"], ["Saturday 2nd January", "2027-01-02"], ["December 24th, 2026", "2026-12-24"],
    ["2027-03-01", "2027-03-01"], ["5/1", "2027-01-05"], ["tomorrow", "2026-12-10"],
  ])("%s → %s", (input, expected) => expect(parseDay(input, today)).toBe(expected));
  it.each(["31/02", "next week", "13/13", "soon"])("rejects %s", (input) => expect(parseDay(input, today)).toBeNull());
});

describe("WhatsApp numbers are stored in the format wa.me needs", () => {
  it.each([["+44 07770 123456", "447770123456"], ["4407770123456", "447770123456"], ["0044 7770 123456", "447770123456"], ["+234 0801 234 5678", "2348012345678"], ["447770123456", "447770123456"]])(
    "%s → %s", (input, out) => expect(normalizePhone(input)).toBe(out));
});
