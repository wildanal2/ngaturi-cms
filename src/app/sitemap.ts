import type { MetadataRoute } from "next";
import { siteIndexingEnabled } from "@/lib/site-indexing";

export const dynamic = "force-dynamic";

/**
 * Marketing pages only. User invitations (and the /undangan-terbaru gallery
 * that links to them) hold personal data and are noindex, so they are not
 * advertised to crawlers here.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!siteIndexingEnabled()) return [];
  const SITE_URL = process.env.BETTER_AUTH_URL!;
  return [
    { url: `${SITE_URL}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE_URL}/templates`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${SITE_URL}/pricing`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE_URL}/legal/privacy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/legal/terms`, changeFrequency: "yearly", priority: 0.2 },
  ];
}
