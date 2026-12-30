import { getActiveTemplates } from "@/lib/templates/availability";
import { TEMPLATES, type TemplatePreset } from "@/lib/templates/catalog";
import { renderLlmsTxt } from "@/lib/seo/llms-txt";
import { siteIndexingEnabled } from "@/lib/site-indexing";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!siteIndexingEnabled()) {
    return new Response("Not found", { status: 404 });
  }
  let templates: TemplatePreset[];
  try {
    templates = await getActiveTemplates();
  } catch {
    templates = TEMPLATES; // DB unavailable: code-backed catalog still ships
  }
  const body = renderLlmsTxt(process.env.BETTER_AUTH_URL!, templates);
  return new Response(body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
