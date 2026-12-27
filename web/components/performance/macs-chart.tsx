"use client";

import { chipWords } from "@/components/chip-head";
import { byChip } from "@/lib/chips";
import { macColour } from "@/lib/mac-colour";
import { figure, macTrend } from "@/lib/performance/shape";
import type { MacPerf } from "@/lib/performance/types";
import { TrendChart } from "./trend-chart";

// Each Mac against macOS, Release by Release, each Mac in its own colour:
// for those labd shows its Macs to.
export function MacsChart({ macs, releases, volunteers }: { macs: MacPerf[]; releases: string[]; volunteers: boolean }) {
  const older = new Map<string, MacPerf[]>();
  for (const m of macs) {
    if (!m.older_build || (!volunteers && m.kind === "Volunteer")) continue;
    const version = m.macos_version ? `${m.macos_version} (${m.older_build})` : m.older_build;
    if (!older.has(version)) older.set(version, []);
    older.get(version)!.push(m);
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
          {[...older].map(([version, rows]) => (
            <div key={version}>
              <h3 className="font-medium">macOS {version}</h3>
              {byChip(rows.sort((a, b) => a.name.localeCompare(b.name)), (m) => m.chip ?? "").map(([chip, macs]) => (
                <div key={chip}>
                  <h4 className="text-caption text-ink-secondary">{chipWords(chip)}</h4>
                  {macs.map((m) => (
                    <p key={m.name + ":" + m.release}>
                      {m.name}{m.release && ` · ${m.release} · Overall ${figure(m.overall)}`}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
