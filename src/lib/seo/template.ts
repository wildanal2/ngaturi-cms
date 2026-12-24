import type { TemplatePreset } from "@/lib/templates/catalog";

export const TEMPLATE_CATEGORY_LABEL: Record<
  TemplatePreset["category"],
  string
> = {
  wedding: "pernikahan",
  khitan: "khitan",
  tahlil: "tahlil",
  aqiqah: "aqiqah",
  engagement: "lamaran",
  birthday: "ulang tahun",
  generic: "acara umum",
};

/** Beranda › Template › <name>, for the template preview page. */
export function templateBreadcrumbJsonLd(
  siteUrl: string,
  t: Pick<TemplatePreset, "id" | "name">,
) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Beranda",
        item: `${siteUrl}/`,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: "Template",
        item: `${siteUrl}/templates`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: t.name,
        item: `${siteUrl}/templates/${t.id}/preview`,
      },
    ],
  };
}
