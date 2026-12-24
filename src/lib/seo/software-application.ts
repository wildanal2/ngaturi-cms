import { PLANS } from "@/lib/payments/plans";

/**
 * schema.org WebApplication for the landing page. Offer prices must match
 * the prices shown on /pricing (both come from PLANS plus the free tier).
 */
export function softwareApplicationJsonLd(siteUrl: string) {
  return {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "Ngaturi",
    url: siteUrl,
    applicationCategory: "LifestyleApplication",
    operatingSystem: "Web",
    inLanguage: "id-ID",
    description:
      "Pembuat undangan digital untuk pernikahan, khitan, aqiqah, dan tahlil: template siap pakai, RSVP, buku tamu, galeri, hitung mundur, dan bagikan lewat WhatsApp.",
    publisher: { "@type": "Organization", name: "Ngaturi", url: siteUrl },
    offers: [
      {
        "@type": "Offer",
        name: "Gratis",
        price: 0,
        priceCurrency: "IDR",
        url: `${siteUrl}/pricing`,
      },
      ...Object.values(PLANS).map((plan) => ({
        "@type": "Offer",
        name: plan.name,
        price: plan.price,
        priceCurrency: "IDR",
        url: `${siteUrl}/pricing`,
        description: plan.perks.join(", "),
      })),
    ],
  };
}
