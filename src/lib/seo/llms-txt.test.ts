import { describe, expect, it } from "vitest";
import { renderLlmsTxt } from "./llms-txt";
import { softwareApplicationJsonLd } from "./software-application";
import { PLANS } from "@/lib/payments/plans";

const templates = [
  {
    id: "lakon-kencana",
    name: "Lakon Kencana",
    description: "Pahargyan bernuansa wayang.",
    category: "wedding" as const,
  },
];

describe("llms.txt (issue #26)", () => {
  const body = renderLlmsTxt("https://ngaturi.com", templates);

  it("follows the llmstxt.org shape: H1, summary blockquote, H2 link lists", () => {
    const lines = body.split("\n");
    expect(lines[0]).toBe("# Ngaturi");
    expect(body).toMatch(/^> Ngaturi adalah layanan undangan digital/m);
    expect(body).toContain("## Halaman utama");
    expect(body).toContain("- [Harga](https://ngaturi.com/pricing):");
  });

  it("states the same prices as PLANS", () => {
    expect(body).toContain("Gratis (Rp 0)");
    for (const plan of Object.values(PLANS)) {
      expect(body).toContain(
        `${plan.name} (Rp ${plan.price.toLocaleString("id-ID")}`,
      );
    }
  });

  it("links template previews, not user invitations", () => {
    expect(body).toContain(
      "- [Lakon Kencana](https://ngaturi.com/templates/lakon-kencana/preview): Pahargyan bernuansa wayang. (pernikahan)",
    );
    const urls = body.match(/https:\/\/ngaturi\.com\/[^\s)]*/g) ?? [];
    for (const url of urls) {
      expect(url).toMatch(
        /^https:\/\/ngaturi\.com\/(|templates(\/.*)?|pricing|legal\/(privacy|terms))$/,
      );
    }
  });
});

describe("WebApplication JSON-LD (issue #26)", () => {
  it("offers the free tier and every paid plan in IDR", () => {
    const ld = softwareApplicationJsonLd("https://ngaturi.com");
    expect(ld["@type"]).toBe("WebApplication");
    expect(ld.offers.map((o) => [o.name, o.price, o.priceCurrency])).toEqual([
      ["Gratis", 0, "IDR"],
      ...Object.values(PLANS).map((p) => [p.name, p.price, "IDR"]),
    ]);
  });
});

describe("template breadcrumb JSON-LD (issue #26)", () => {
  it("links Beranda > Template > template preview", async () => {
    const { templateBreadcrumbJsonLd } = await import("./template");
    const ld = templateBreadcrumbJsonLd("https://ngaturi.com", {
      id: "navy-elegan",
      name: "Navy Elegan",
    });
    expect(ld.itemListElement.map((i) => [i.position, i.name, i.item])).toEqual(
      [
        [1, "Beranda", "https://ngaturi.com/"],
        [2, "Template", "https://ngaturi.com/templates"],
        [3, "Navy Elegan", "https://ngaturi.com/templates/navy-elegan/preview"],
      ],
    );
  });
});
