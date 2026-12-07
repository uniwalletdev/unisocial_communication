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
