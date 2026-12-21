"use client";

import { macColour } from "@/lib/mac-colour";
import { macTrend } from "@/lib/performance/shape";
import type { MacPerf } from "@/lib/performance/types";
import { TrendChart } from "./trend-chart";

// Each Mac against macOS, Release by Release, each Mac in its own colour:
// for those labd shows its Macs to.
export function MacsChart({ macs, releases, volunteers }: { macs: MacPerf[]; releases: string[]; volunteers: boolean }) {
  const older = new Map<string, Set<string>>();
  for (const m of macs) {
    if (!m.older_build || (!volunteers && m.kind === "Volunteer")) continue;
    if (!older.has(m.older_build)) older.set(m.older_build, new Set());
    older.get(m.older_build)!.add(m.name);
  }
  return (
    <div className="grid gap-3">
      <TrendChart
        id="macs"
        title="Each Mac against macOS"
        description={`Each Mac's Overall, Release by Release, as a percent of macOS on the same Mac.${volunteers ? "" : " Volunteers' Macs are hidden."}`}
        trend={macTrend(macs.filter(m => !m.older_build), releases, volunteers)}
        of="Mac"
        colourOf={(s) => macColour(s.key).variable}
        reference={{ value: 100, label: "macOS" }}
        panel="[--panel-bg:var(--panel-latency)]"
      />
      {older.size > 0 && (
        <section aria-label="Waiting for a macOS run" className="lab-panel grid gap-2">
          <h2 className="text-panel font-medium">Waiting for a macOS run</h2>
          {[...older].map(([build, names]) => (
            <p key={build}>macOS {build} · {[...names].sort().join(", ")}</p>
          ))}
        </section>
      )}
    </div>
  );
}
