"use client";

import { useRouter } from "next/navigation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type PerfAsk, askQuery } from "@/lib/performance/ask";
import { metricAcross, rowKey, signed, value } from "@/lib/performance/shape";
import type { PerfExport, PerfExportMetric } from "@/lib/performance/types";
import { Bar, Change } from "./parts";
import { withBase } from "@/lib/base-path";

const select =
  "h-8 max-w-full rounded-md border border-input bg-card px-2 text-ui text-foreground focus-visible:outline-2 focus-visible:outline-focus-ring";

// One benchmark of a Configuration across Releases, oldest first: bars from
// a common zero against a shared maximum, the score, macOS's value, and the
// change from the first Release, the Base. The table is the chart.
export function MetricTable({
  exports,
  configKey,
  metrics,
  metric,
  ask,
  path,
  api,
}: {
  exports: PerfExport[];
  configKey: string;
  metrics: PerfExportMetric[];
  metric: string;
  ask: PerfAsk;
  path: string;
  // labd's "API differs" words for the row shown, or nothing.
  api: string;
}) {
  const router = useRouter();
  const { unit, higher, rows } = metricAcross(exports, configKey, metric);
  const max = Math.max(0, ...rows.map((r) => r.score ?? 0));
  return (
    <section aria-labelledby="metric-title" className="lab-panel grid min-w-0 content-start gap-4 [--panel-bg:var(--panel-comparison)]">
      <div className="grid gap-1">
        <h2 id="metric-title" className="text-panel font-medium">
          A benchmark across Releases
        </h2>
        <p className="text-caption text-muted-foreground">
          Omarchy&apos;s score{unit ? ` in ${unit}` : ""}, {higher ? "higher" : "lower"} is better; the change is
          from the Base, the first Release measured, where it is on the same Macs and the same macOS build.
        </p>
      </div>
      <form method="get" action={withBase(path)} onSubmit={(e) => e.preventDefault()}>
        {ask.older && <input type="hidden" name="older" value="1" />}
        {ask.set ? <input type="hidden" name="set" value={ask.set} /> : null}
        {ask.release ? <input type="hidden" name="release" value={ask.release} /> : null}
        {ask.volunteers ? null : <input type="hidden" name="volunteers" value="false" />}
        <label className="grid gap-1 text-caption text-ink-secondary">
          Benchmark
          <select
            name="metric"
            defaultValue={metric}
            className={select}
            onChange={(e) => router.push(`${path}${askQuery({ ...ask, metric: e.currentTarget.value })}`, { scroll: false })}
          >
            {metrics.map((m) => (
              <option key={rowKey(m)} value={rowKey(m)}>
                {m.category}: {m.metric}
                {m.capacity ? ` · SSD ${m.capacity} GB` : ""}
              </option>
            ))}
          </select>
        </label>
        {api ? <p className="mt-1 text-caption text-result-partial">{api}</p> : null}
        <noscript>
          <button type="submit" className="mt-2 h-8 rounded-md border border-input px-3 text-ui">
            Show
          </button>
        </noscript>
      </form>
      <Table className="text-ui">
        <TableHeader>
          <TableRow className="border-rule-grid hover:bg-transparent">
            <TableHead scope="col" className="text-ink-secondary">
              Release
            </TableHead>
            <TableHead scope="col" className="w-1/4 text-ink-secondary">
              <span className="sr-only">Bar</span>
            </TableHead>
            <TableHead scope="col" className="text-right text-ink-secondary">
              Score
            </TableHead>
            <TableHead scope="col" className="text-right text-ink-secondary">
              macOS
            </TableHead>
            <TableHead scope="col" className="text-right text-ink-secondary">
              Change
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, at) => {
            const base = rows.findIndex((x) => x.score !== null);
            return (
              <TableRow key={r.release} className="border-rule-grid hover:bg-transparent">
                <TableHead scope="row" className="font-mono text-id font-normal text-ink-body">
                  {r.release}
                </TableHead>
                <TableCell>
                  <Bar value={r.score} max={max} />
                </TableCell>
                <TableCell className="text-right font-mono text-data">{value(r.score)}</TableCell>
                <TableCell className="text-right font-mono text-data text-ink-secondary">{value(r.macos)}</TableCell>
                <TableCell className="text-right">
                  {r.unlike ? (
                    <span className="inline-block text-caption whitespace-normal text-muted-foreground">not like with like</span>
                  ) : (
                    <Change text={at === base ? "Base" : signed(r.change)} way={at === base ? null : r.way} />
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}
