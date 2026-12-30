import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ select: vi.fn() }));

vi.mock("@/lib/db", () => ({
  db: { select: mocks.select },
}));

import sitemap from "./sitemap";
afterEach(() => vi.unstubAllEnvs());

describe("sitemap", () => {
  it("lists marketing pages only, never user invitations", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://ngaturi.com");
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toEqual([
      "https://ngaturi.com/",
      "https://ngaturi.com/templates",
      "https://ngaturi.com/pricing",
      "https://ngaturi.com/legal/privacy",
      "https://ngaturi.com/legal/terms",
    ]);
    expect(urls).not.toContain("https://ngaturi.com/undangan-terbaru");
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("omits review URLs when indexing is disabled", async () => {
    vi.stubEnv("SITE_INDEXING_ENABLED", "false");
    await expect(sitemap()).resolves.toEqual([]);
  });
});
