import { connection } from "next/server";
import { getActiveTemplate } from "@/lib/templates/availability";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { resolveTemplateComposition } from "@/lib/templates/catalog";
import { hydrateTemplateSections } from "@/lib/templates/hydrate";
import { InvitationRenderer } from "@/lib/invitation/renderer";
import { InvitationCover } from "@/components/invitation/cover";
import type { SectionData } from "@/sections/types";
import { serializeJsonLd } from "@/lib/security/json-ld";
import {
  TEMPLATE_CATEGORY_LABEL,
  templateBreadcrumbJsonLd,
} from "@/lib/seo/template";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  await connection();
  const { id } = await params;
  const t = await getActiveTemplate(id);
  if (!t) return { title: "Template" };
  const title = `Template ${t.name}`;
  return {
    title,
    description: `${t.description} Template undangan digital ${TEMPLATE_CATEGORY_LABEL[t.category]} Ngaturi — coba gratis dan ubah teks, foto, serta warnanya.`,
    alternates: { canonical: `/templates/${t.id}/preview` },
    openGraph: {
      title,
      description: t.description,
      url: `/templates/${t.id}/preview`,
      images: [
        { url: `/templates/${t.id}/card`, width: 600, height: 800, alt: title },
      ],
    },
  };
}

export default async function TemplatePreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  const t = await getActiveTemplate(id);
  if (!t) notFound();

  const sections: SectionData[] = hydrateTemplateSections(t);

  return (
    <div className="min-h-screen bg-white">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd(
            templateBreadcrumbJsonLd(process.env.BETTER_AUTH_URL!, t),
          ),
        }}
      />
      <div className="sticky top-0 z-50 flex items-center justify-between border-b border-line bg-paper/95 px-4 py-2.5 backdrop-blur">
        <Link
          href="/templates"
          className="text-sm text-ink-soft hover:text-ink"
        >
          ← Semua template
        </Link>
        <h1 className="font-sans text-sm font-medium tracking-normal">
          {t.name}
        </h1>
        <Link
          href={`/templates/${t.id}/use`}
          className="rounded-full bg-forest px-4 py-1.5 text-sm font-medium text-cream hover:bg-forest-600"
        >
          Pakai template
        </Link>
      </div>

      <div
        className={
          t.id === "lakon-kencana"
            ? "relative w-full"
            : resolveTemplateComposition(t.id) === "cinematic-vintage"
              ? "relative mx-auto max-w-[1120px]"
              : "relative mx-auto max-w-lg"
        }
      >
        {!t.sections.some((s) => s.type === "cover") &&
        resolveTemplateComposition(t.id) !== "cinematic-vintage" ? (
          <InvitationCover
            names={
              (t.sections.find((s) => s.type === "hero")?.props
                ?.couple_names as string) ?? t.name
            }
            guestName={null}
            global={t.global_settings}
          />
        ) : null}
        <InvitationRenderer
          opening={
            !t.sections.some((s) => s.type === "cover") &&
            resolveTemplateComposition(t.id) === "cinematic-vintage" ? (
              <InvitationCover
                names={
                  (t.sections.find((s) => s.type === "hero")?.props
                    .couple_names as string) ?? t.name
                }
                guestName={null}
                global={t.global_settings}
              />
            ) : undefined
          }
          sections={sections}
          global={t.global_settings}
          composition={resolveTemplateComposition(t.id)}
          isPreview
        />
      </div>
    </div>
  );
}
