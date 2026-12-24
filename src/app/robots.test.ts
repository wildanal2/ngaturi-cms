import { afterEach, describe, expect, it, vi } from "vitest";
import robots from "./robots";

type Group = {
  userAgent?: string | string[];
  allow?: string | string[];
  disallow?: string | string[];
};

const PRIVATE = ["/dashboard", "/builder", "/admin", "/api", "/invitations"];

function groups(): Group[] {
  const { rules } = robots();
  return Array.isArray(rules) ? rules : [rules];
}

function groupFor(agent: string): Group | undefined {
  return groups().find((g) =>
    ([] as string[]).concat(g.userAgent ?? []).includes(agent),
  );
}

afterEach(() => vi.unstubAllEnvs());

describe("robots (issue #26)", () => {
  it("keeps private app paths closed to every crawler", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://ngaturi.com");
    expect(groupFor("*")).toMatchObject({ allow: "/", disallow: PRIVATE });
  });

  it("does not name AI search/assistant fetchers, so they inherit the * group", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://ngaturi.com");
    for (const agent of [
      "OAI-SearchBot",
      "ChatGPT-User",
      "Claude-SearchBot",
      "Claude-User",
      "PerplexityBot",
      "Googlebot",
      "bingbot",
      "Applebot",
    ]) {
      expect(groupFor(agent)).toBeUndefined();
    }
  });

  it("blocks training-only crawlers entirely", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://ngaturi.com");
    for (const agent of [
      "GPTBot",
      "ClaudeBot",
      "meta-externalagent",
      "CCBot",
    ]) {
      expect(groupFor(agent)).toMatchObject({ disallow: "/" });
      expect(groupFor(agent)?.allow).toBeUndefined();
    }
  });

  it("lets Gemini use marketing pages but never root-level invitation slugs", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://ngaturi.com");
    const gemini = groupFor("Google-Extended");
    expect(gemini?.disallow).toBe("/");
    expect(gemini?.allow).toEqual(
      expect.arrayContaining(["/$", "/templates", "/pricing"]),
    );
    // A bare "/" allow would win over Disallow: / and expose /<slug>.
    expect(gemini?.allow).not.toContain("/");
  });

  it("publishes the sitemap without the non-standard Host line", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://ngaturi.com");
    const result = robots();
    expect(result.sitemap).toBe("https://ngaturi.com/sitemap.xml");
    expect(result.host).toBeUndefined();
  });

  it("keeps public pages fetchable but adds no AI groups when indexing is disabled", () => {
    vi.stubEnv("SITE_INDEXING_ENABLED", "false");
    const result = robots();
    expect(result.rules).toEqual({
      userAgent: "*",
      allow: "/",
      disallow: PRIVATE,
    });
    expect(result.sitemap).toBeUndefined();
  });
});
