import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ViewsChart } from "./views-chart";

const days = Array.from({ length: 14 }, (_, i) => ({
  label: `${i + 17}/12`,
  count: i,
}));

describe("ViewsChart", () => {
  const html = renderToStaticMarkup(<ViewsChart data={days} />);

  it("lets all 14 columns shrink below their label width", () => {
    expect(html.match(/<li class="[^"]*\bmin-w-0\b/g)).toHaveLength(14);
  });

  it("scales bars inside a track with a definite height", () => {
    expect(html.match(/class="flex h-28 w-full items-end"/g)).toHaveLength(14);
    expect(html).toContain("height:100%");
    expect(html).toContain("height:0%;min-height:0");
  });

  it("keeps every value available as tooltip and screen reader text", () => {
    for (const { label, count } of days) {
      expect(html).toContain(`title="${label}: ${count} kunjungan"`);
      expect(html).toContain(`${label}: ${count} kunjungan</span>`);
    }
  });

  it("always shows today's label on phones", () => {
    const labels = [
      ...html.matchAll(/<span aria-hidden="true" class="([^"]*)"/g),
    ];
    expect(labels).toHaveLength(14);
    expect(labels.at(-1)?.[1]).not.toContain("invisible");
    expect(labels.filter(([, c]) => c.includes("invisible"))).toHaveLength(7);
  });

  it("renders without data", () => {
    expect(() => renderToStaticMarkup(<ViewsChart data={[]} />)).not.toThrow();
  });
});
