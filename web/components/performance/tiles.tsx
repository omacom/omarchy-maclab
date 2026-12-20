import { categoryOf, figure, trendOf } from "@/lib/performance/shape";
import type { PerfExport, PerfExportComparison } from "@/lib/performance/types";
import { Sparkline } from "./parts";

// A tile per category: its figure on the Release shown, its coverage, and a
// sparkline of it across Releases, whose values are in the chart's table.
export function Tiles({ headline, exports, configuration }: { headline: PerfExportComparison; exports: PerfExport[]; configuration: string }) {
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Categories">
      {(headline.categories ?? []).map((c) => {
        const line = trendOf(exports, categoryOf(c.name), c.name).series.find((s) => s.key === configuration);
        return (
          <li key={c.name} className="lab-panel flex items-center justify-between gap-3 [--panel-bg:var(--tile-median)]">
            <div className="grid gap-1">
              <span className="text-caption text-ink-secondary">{c.name}</span>
              <span className="font-mono text-stat">{figure(c.figure)}</span>
              <span className="text-caption text-muted-foreground">
                {c.coverage.measured} of {c.coverage.rows} measured
              </span>
            </div>
            <Sparkline series={line ?? { values: [], joined: [] }} />
          </li>
        );
      })}
    </ul>
  );
}
