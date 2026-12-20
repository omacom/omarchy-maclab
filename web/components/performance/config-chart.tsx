"use client";

import { categoryOf, overallOf, type Series, trendOf } from "@/lib/performance/shape";
import type { PerfExport } from "@/lib/performance/types";
import { TrendChart } from "./trend-chart";

// One Configuration's Overall against macOS, Release by Release; its table
// has each category's too, which the tiles draw as sparklines.
export function ConfigChart({ exports, configuration, categories }: { exports: PerfExport[]; configuration: string; categories: string[] }) {
  const one = (pick: Parameters<typeof trendOf>[1], name: string, category?: string) => {
    const t = trendOf(exports, pick, category);
    const s = t.series.find((x) => x.key === configuration);
    return { releases: t.releases, series: s ? { ...s, key: name, label: name, name } : null };
  };
  const overall = one(overallOf, "Overall");
  const series = [overall.series, ...categories.map((c) => one(categoryOf(c), c, c).series)].filter((s): s is Series => s !== null);
  return (
    <TrendChart
      id="trend"
      title="Overall against macOS, Release by Release"
      description="As a percent of macOS on the same Macs. 100% is macOS."
      trend={{ releases: overall.releases, series }}
      of="Figure"
      reference={{ value: 100, label: "macOS" }}
      panel="[--panel-bg:var(--panel-latency)]"
      colourOf={() => "var(--chart-2)"}
      draws={1}
      more="Each category is in the table too."
    />
  );
}
