export function ViewsChart({
  data,
}: {
  data: { label: string; count: number }[];
}) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <div className="rounded-xl border border-line bg-paper p-4">
      <ol role="list" className="flex gap-1 sm:gap-1.5">
        {data.map((d, i) => (
          // min-w-0: without it each column is at least as wide as its label
          // and 14 of them push the page wider than a phone.
          <li
            key={i}
            className="flex min-w-0 flex-1 flex-col items-center gap-1"
          >
            {/* Fixed height: percentage bars need a definite parent height. */}
            <div
              aria-hidden
              className="flex h-28 w-full items-end"
              title={`${d.label}: ${d.count} kunjungan`}
            >
              <div
                data-bar
                className="w-full rounded-t bg-forest/80"
                style={{
                  height: `${(d.count / max) * 100}%`,
                  minHeight: d.count ? 4 : 0,
                }}
              />
            </div>
            {/* Phones fit every second label; today (last) always shows. */}
            <span
              aria-hidden
              className={`text-[9px] whitespace-nowrap text-muted ${
                (data.length - 1 - i) % 2 ? "invisible sm:visible" : ""
              }`}
            >
              {d.label}
            </span>
            <span className="sr-only">
              {d.label}: {d.count} kunjungan
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
