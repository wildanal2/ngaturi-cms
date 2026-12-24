import { PLANS } from "@/lib/payments/plans";
import type { TemplatePreset } from "@/lib/templates/catalog";
import { TEMPLATE_CATEGORY_LABEL } from "./template";

const rupiah = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;

/**
 * Markdown summary for AI assistants (https://llmstxt.org). Marketing facts
 * only: never list user invitations here — they hold personal data.
 */
export function renderLlmsTxt(
  siteUrl: string,
  templates: Pick<TemplatePreset, "id" | "name" | "description" | "category">[],
) {
  const plans = Object.values(PLANS);
  const lines = [
    "# Ngaturi",
    "",
    "> Ngaturi adalah layanan undangan digital (website undangan) asal Indonesia untuk pernikahan, khitan, aqiqah, tahlil, lamaran, dan acara umum. Pengguna memilih template, mengisi teks dan foto di builder dengan pratinjau langsung, lalu membagikan tautan undangan lewat WhatsApp. Undangan pertama gratis.",
    "",
    "Ngaturi is an Indonesian digital invitation (wedding website) builder. Content is in Indonesian.",
    "",
    "Fitur utama: sampul dengan nama tamu personal, profil mempelai, hitung mundur, lokasi dan rangkaian acara dengan peta, RSVP, buku tamu/ucapan, galeri foto, amplop digital (rekening dan e-wallet), musik latar, tautan personal per tamu, dan QR code.",
    "",
    "## Halaman utama",
    "",
    `- [Beranda](${siteUrl}/): ringkasan layanan, fitur, cara kerja, dan FAQ`,
    `- [Template](${siteUrl}/templates): katalog template undangan yang bisa dipakai`,
    `- [Harga](${siteUrl}/pricing): paket Gratis, Basic, dan Premium`,
    `- [Kebijakan privasi](${siteUrl}/legal/privacy)`,
    `- [Syarat & ketentuan](${siteUrl}/legal/terms)`,
    "",
    "## Harga",
    "",
    "- Gratis (Rp 0): 1 undangan, 3 hari mencoba semua fitur, ada watermark Ngaturi. Undangan yang sudah dipublikasikan tetap tayang setelah masa coba.",
    ...plans.map(
      (p) =>
        `- ${p.name} (${rupiah(p.price)}, sekali bayar per undangan, bukan langganan): ${p.perks.join(", ")}.`,
    ),
    "",
    "## Template",
    "",
    ...templates.map(
      (t) =>
        `- [${t.name}](${siteUrl}/templates/${t.id}/preview): ${t.description} (${TEMPLATE_CATEGORY_LABEL[t.category]})`,
    ),
    "",
  ];
  return lines.join("\n");
}
