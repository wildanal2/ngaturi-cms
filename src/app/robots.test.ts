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

/**
 * Google's robots.txt matching (RFC 9309 + `*`/`$`): the longest matching
 * rule wins and Allow wins ties.
 */
function googleAllows(group: Group, path: string): boolean {
  const toRegex = (rule: string) =>
    new RegExp(
      "^" + rule.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*"),
    );
  let best = { length: -1, allow: true };
  for (const [rules, allow] of [
    [([] as string[]).concat(group.allow ?? []), true],
    [([] as string[]).concat(group.disallow ?? []), false],
  ] as const) {
    for (const rule of rules) {
      if (!toRegex(rule).test(path)) continue;
      if (rule.length > best.length || (rule.length === best.length && allow)) {
        best = { length: rule.length, allow };
      }
    }
  }
  return best.allow;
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
      "meta-webindexer",
      "Amzn-SearchBot",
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
    const gemini = groupFor("Google-Extended")!;
    const allowed = (path: string) => googleAllows(gemini, path);

    for (const path of [
      "/",
      "/templates",
      "/templates/navy-elegan/preview",
      "/pricing",
      "/legal/privacy",
      "/llms.txt",
    ]) {
      expect(allowed(path), path).toBe(true);
    }
    // Custom slugs may start with a marketing word: prefix rules must not
    // leak them (review finding on #46).
    for (const path of [
      "/alya-bima",
      "/templates-rina-dimas",
      "/pricingan-x1y2",
      "/legalita-budi",
      "/llms.txt-x",
      "/undangan-terbaru",
      "/kelola-tamu/token",
    ]) {
      expect(allowed(path), path).toBe(false);
    }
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
