import { describe, expect, it } from "vitest";
import { makeSlug, slugify, validateCustomSlug } from "./slug";

describe("slugify", () => {
  it("lowercases, strips punctuation, collapses separators", () => {
    expect(slugify("Andi & Rima!")).toBe("andi-rima");
    expect(slugify("  The Wedding Of  ")).toBe("the-wedding-of");
    expect(slugify("WildanFirda")).toBe("wildanfirda");
  });
  it("keeps slugs ASCII so they are valid subdomain labels (#34)", () => {
    expect(slugify("José & María")).toBe("jose-maria");
    expect(slugify("Weiß Ümit")).toBe("wei-umit");
    expect(slugify("婚礼 Andi")).toBe("andi");
    expect(slugify("婚礼")).toBe("");
  });
  it("never ends with a hyphen after truncation", () => {
    const s = slugify(`${"a".repeat(39)} b`);
    expect(s).toBe("a".repeat(39));
    expect(makeSlug(`${"a".repeat(39)} b`)).toMatch(/^a{39}-[a-z0-9]{6}$/);
  });
});

describe("makeSlug", () => {
  it("appends a random suffix", () => {
    const s = makeSlug("Andi Rima");
    expect(s).toMatch(/^andi-rima-[a-z0-9]{6}$/);
  });
});

describe("validateCustomSlug", () => {
  it("accepts a clean slug", () => {
    expect(validateCustomSlug("andi-rima")).toEqual({ slug: "andi-rima" });
    expect(validateCustomSlug("Andi Rima")).toEqual({ slug: "andi-rima" });
  });
  it("rejects too short", () => {
    expect(validateCustomSlug("ab")).toHaveProperty("error");
  });
  it("rejects reserved words", () => {
    expect(validateCustomSlug("admin")).toHaveProperty("error");
    expect(validateCustomSlug("Dashboard")).toHaveProperty("error");
  });
  it("rejects names kept for hostnames and newer routes", () => {
    for (const name of ["www", "dev", "media-dev", "kelola-tamu", "staging"])
      expect(validateCustomSlug(name)).toHaveProperty("error");
  });
  it("normalises then validates", () => {
    expect(validateCustomSlug("--Wildan & Firda--")).toEqual({
      slug: "wildan-firda",
    });
  });
});
