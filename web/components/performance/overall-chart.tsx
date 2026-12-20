"use client";

import { overallOf, trendOf } from "@/lib/performance/shape";
import type { PerfExport } from "@/lib/performance/types";
import { TrendChart } from "./trend-chart";

// Each Configuration's Overall against macOS, Release by Release.
export function OverallChart({ exports }: { exports: PerfExport[] }) {
  return (
    <TrendChart
      id="trend"
      title="Overall against macOS, Release by Release"
      description="Each Configuration by its chip and cores (CPU/GPU), as a percent of macOS on the same Macs. 100% is macOS."
      trend={trendOf(exports, overallOf)}
      of="Configuration"
      reference={{ value: 100, label: "macOS" }}
      panel="[--panel-bg:var(--panel-latency)]"
    />
  );
}
