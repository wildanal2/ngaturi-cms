import type { MetadataRoute } from "next";
import { siteIndexingEnabled } from "@/lib/site-indexing";

export const dynamic = "force-dynamic";

/** Never crawlable by anyone. */
const PRIVATE_PATHS = [
  "/dashboard",
  "/builder",
  "/admin",
  "/api",
  "/invitations",
];

/**
 * Marketing pages that Gemini (Google-Extended) may use. `/$` is the landing
 * page only: with `Disallow: /` in the same group the longest match wins, so
 * root-level invitation slugs (`/<slug>`) stay excluded without listing them.
 */
const GEMINI_ALLOWED_PATHS = [
  "/$",
  "/templates",
  "/pricing",
  "/legal",
  "/llms.txt",
];

/**
 * Crawlers that only collect model-training data. Blocking them does not
 * remove Ngaturi from AI answers: each vendor's search/assistant fetcher
 * (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot,
 * Applebot, bingbot, Googlebot, ...) is a separate token and falls through to
 * the `*` group.
 */
const AI_TRAINING_BOTS = [
  "GPTBot",
  "ClaudeBot",
  "anthropic-ai",
  "Claude-Web",
  "Applebot-Extended",
  "meta-externalagent",
  "Amazonbot",
  "MistralAI-Training",
  "cohere-training-data-crawler",
  "cohere-ai",
  "CCBot",
  "Bytespider",
  "DeepSeekBot",
];

export default function robots(): MetadataRoute.Robots {
  const everyone = { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS };
  // Crawlers must be able to fetch public pages to observe noindex headers/meta.
  if (!siteIndexingEnabled()) return { rules: everyone };
  const siteUrl = process.env.BETTER_AUTH_URL!;
  return {
    // RFC 9309: a crawler obeys only the most specific group naming it, so
    // every named group must carry its own restrictions.
    rules: [
      everyone,
      // Google-Extended also controls Gemini app grounding; allowed on
      // marketing pages only so invitations never reach Gemini.
      {
        userAgent: "Google-Extended",
        allow: GEMINI_ALLOWED_PATHS,
        disallow: "/",
      },
      { userAgent: AI_TRAINING_BOTS, disallow: "/" },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
