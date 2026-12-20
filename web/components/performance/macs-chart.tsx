"use client";

import { macColour } from "@/lib/mac-colour";
import { macTrend } from "@/lib/performance/shape";
import type { MacPerf } from "@/lib/performance/types";
import { TrendChart } from "./trend-chart";

// Each Mac against macOS, Release by Release, each Mac in its own colour:
// for those labd shows its Macs to.
export function MacsChart({ macs, releases, volunteers }: { macs: MacPerf[]; releases: string[]; volunteers: boolean }) {
  return (
    <TrendChart
      id="macs"
      title="Each Mac against macOS"
      description={`Each Mac's Overall, Release by Release, as a percent of macOS on the same Mac.${volunteers ? "" : " Volunteers' Macs are hidden."}`}
      trend={macTrend(macs, releases, volunteers)}
      of="Mac"
      colourOf={(s) => macColour(s.key).variable}
      reference={{ value: 100, label: "macOS" }}
      panel="[--panel-bg:var(--panel-latency)]"
    />
  );
}
