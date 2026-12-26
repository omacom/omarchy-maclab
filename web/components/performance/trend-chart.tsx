"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { BrowserChart } from "@/components/browser-chart";
import { ChipRow, chipWords } from "@/components/chip-head";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { byChip, generationOf } from "@/lib/chips";
import { dashes, drawn, figure, maxSeries, rowsOf, type Series, type Trend } from "@/lib/performance/shape";
import { cn } from "@/lib/utils";
import { ViewToggle } from "./view-toggle";

// A series' colour by its place: the design's six, written out in full.
export const seriesColours = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)"];

type Props = {
  id: string;
  title: string;
  description: string;
  trend: Trend;
  // What a series is called in the table's first column.
  of: string;
  // A series' colour; by its place unless given.
  colourOf?: (s: Series, at: number) => string;
  // A line across the chart at this value, labelled: macOS at 100%.
  reference?: { value: number; label: string };
  panel?: string;
  // How many series the chart draws, the first ones; the table has them all.
  draws?: number;
  // What the table holds that the chart does not draw.
  more?: string;
};

// anew says a value is not like with like with an earlier one of its series.
function anew(s: Series, at: number): boolean {
  return s.values[at] !== null && !s.joined[at] && !s.bridges?.some(([, end]) => end === at) && s.values.slice(0, at).some((v) => v !== null);
}

function lastAt(s: Series): number {
  for (let i = s.values.length - 1; i >= 0; i--) if (s.values[i] !== null) return i;
  return -1;
}

// The plot's height in px, under the chart's 256 px less its axis.
const plotHeight = 224;
// The least room between two names at the lines' ends, in px.
const labelGap = 12;

// endNudges moves the names at the lines' ends apart where their lines end
// close together, keeping their order: px down (positive) or up per series.
export function endNudges(series: Series[], ceiling: number): Map<string, number> {
  const ends = series
    .map((s) => ({ key: s.key, y: (() => {
      const at = lastAt(s);
      return at < 0 ? null : plotHeight * (1 - (s.values[at] as number) / ceiling);
    })() }))
    .filter((e): e is { key: string; y: number } => e.y !== null)
    .sort((a, b) => a.y - b.y);
  const out = new Map<string, number>();
  let floor = -Infinity;
  for (const e of ends) {
    const y = Math.max(e.y, floor + labelGap);
    out.set(e.key, y - e.y);
    floor = y;
  }
  return out;
}

// Macs come under their chip; other series are one group with no heading.
const groups = (series: Series[]): [string | null, Series[]][] =>
  series.some((s) => s.chip !== undefined) ? byChip(series, (s) => s.chip ?? "") : [[null, series]];

type Point = { payload?: Record<string, unknown>; dataKey?: unknown; value?: unknown };

function Tip({ active, payload, label, names }: { active?: boolean; payload?: Point[]; label?: unknown; names: Map<string, Series> }) {
  if (!active || !payload?.length) return null;
  const points = new Map<Series, number>();
  for (const p of payload) {
    const series = names.get(String(p.dataKey));
    if (series && typeof p.value === "number") points.set(series, p.value);
  }
  return (
    <div className="grid gap-1 rounded-md bg-popover px-3 py-2 font-mono text-data shadow-popover">
      <p className="text-ink-secondary">{String(label)}</p>
      {[...points].map(([s, value]) => (
        <p key={s.key} className="flex justify-between gap-4 text-ink-primary">
          <span>{s.label}</span>
          <span>{figure(value)}</span>
        </p>
      ))}
    </div>
  );
}

// A trend across Releases: a line per series, each with its colour, its own
// dash and its name at its end, so that no line needs its colour to be told
// apart. The legend isolates a series; the table has every figure.
export function TrendChart({ id, title, description, trend, of, colourOf, reference, panel, draws, more: moreNote }: Props) {
  const [table, setTable] = useState(false);
  const [only, setOnly] = useState<string | null>(null);
  const shown = draws === undefined ? drawn(trend) : { ...trend, series: drawn(trend).series.slice(0, draws) };
  const colour = (s: Series, at: number) => colourOf?.(s, at) ?? seriesColours[at % seriesColours.length];
  // Series keys may hold any character; a run's data key is its place.
  const { rows, runs } = rowsOf({ releases: shown.releases, series: shown.series.map((s, at) => ({ ...s, key: `s${at}` })) });
  const names = new Map(runs.map((r) => [r.key, shown.series[r.series]]));
  const breaks = trend.series.some((s) => s.values.some((_, at) => anew(s, at)));
  const values = shown.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const top = Math.max(reference?.value ?? 0, ...values);
  const ceiling = Math.ceil((top * 1.08) / 10) * 10;
  // The isolated series is drawn last, on top.
  const order = runs.toSorted((a, b) => Number(shown.series[a.series].key === only) - Number(shown.series[b.series].key === only));
  const more = trend.series.length - shown.series.length;
  const nudge = endNudges(shown.series, ceiling);

  return (
    <section aria-labelledby={`${id}-title`} className={cn("lab-panel grid content-start gap-4", panel)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id={`${id}-title`} className="text-panel font-medium">
            {title}
          </h2>
          <p className="text-caption text-muted-foreground">{description} Each line joins like-for-like figures to the previous qualified Release.</p>
        </div>
        <ViewToggle table={table} onChange={setTable} label={title} />
      </div>
      {trend.series.length === 0 || trend.releases.length === 0 ? (
        <p className="text-muted-foreground">Nothing measured to draw yet.</p>
      ) : table ? (
        <Table className="text-ui">
          {breaks ? null : <caption className="sr-only">{title}</caption>}
          <TableHeader>
            <TableRow className="border-rule-grid hover:bg-transparent">
              <TableHead scope="col" className="text-ink-secondary">
                {of}
              </TableHead>
              {trend.releases.map((r) => (
                <TableHead key={r} scope="col" className="text-right font-mono text-id text-ink-secondary">
                  {r}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          {groups(trend.series).map(([chip, series]) => (
            <TableBody key={chip}>
              {chip === null ? null : <ChipRow chip={chip} columns={trend.releases.length + 1} />}
              {series.map((s) => (
                <TableRow key={s.key} className="border-rule-grid hover:bg-transparent">
                  <TableHead scope="row" className="font-normal text-ink-body">
                    {s.name}
                  </TableHead>
                  {s.values.map((v, at) => (
                    <TableCell key={at} className="text-right font-mono text-data">
                      {figure(v)}
                      {anew(s, at) ? (
                        <>
                          <span aria-hidden="true">*</span>
                          <span className="sr-only"> (not like with like with the previous qualified Release)</span>
                        </>
                      ) : null}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          ))}
          {breaks ? (
            <caption className="caption-bottom pt-2 text-left text-caption text-muted-foreground">
              * Not like with like with the previous qualified Release: other rows, Macs or macOS build, so no trend is drawn.
            </caption>
          ) : null}
        </Table>
      ) : (
        <>
          <BrowserChart config={{}} className="aspect-auto h-64 w-full" role="figure" aria-label={title}>
            <LineChart data={rows} margin={{ top: 8, right: 88, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--rule-grid)" />
              <XAxis dataKey="release" tickLine={false} axisLine={false} tickMargin={8} className="font-mono text-axis" />
              <YAxis
                domain={[0, ceiling]}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                width={44}
                tickFormatter={(v: number) => `${v}%`}
                className="font-mono text-axis"
              />
              {reference ? (
                <ReferenceLine
                  y={reference.value}
                  stroke="var(--rule-essential)"
                  strokeDasharray="3 3"
                  label={{ value: reference.label, position: "insideTopLeft", fill: "var(--text-secondary)", fontSize: 11 }}
                />
              ) : null}
              <Tooltip
                cursor={{ stroke: "var(--rule-guide)", strokeDasharray: "3 3" }}
                isAnimationActive={false}
                content={<Tip names={names} />}
              />
              {order.map((run) => {
                const at = run.series;
                const s = shown.series[at];
                const dim = only !== null && only !== s.key;
                const end = lastAt(s);
                return (
                  <Line
                    key={run.key}
                    dataKey={run.key}
                    name={s.label}
                    type="linear"
                    stroke={colour(s, at)}
                    strokeWidth={1.5}
                    strokeDasharray={dashes[at]}
                    strokeOpacity={dim ? 0.25 : 1}
                    strokeLinejoin="round"
                    // A Release joined to neither neighbour is a point.
                    dot={run.first === run.last ? { r: 2, fill: colour(s, at), stroke: "none", fillOpacity: dim ? 0.25 : 1 } : false}
                    activeDot={{ r: 4, fill: colour(s, at), stroke: "none" }}
                    connectNulls={run.bridge}
                    isAnimationActive={false}
                    label={({ x, y, index }: { x?: number | string; y?: number | string; index?: number }) =>
                      !run.bridge && index === end && run.last === end && !dim ? (
                        <text key={s.key} x={Number(x) + 8} y={Number(y)} dy={4 + (nudge.get(s.key) ?? 0)} fill={colour(s, at)} className="font-mono text-axis">
                          {s.label}
                        </text>
                      ) : (
                        <g key={`${run.key}-${index}`} />
                      )
                    }
                  />
                );
              })}
            </LineChart>
          </BrowserChart>
          <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label={`${title}: series`}>
            {shown.series.map((s, at) => (
              <li key={s.key} className={s.chip === undefined ? undefined : "inline-flex items-baseline gap-1"}>
                {s.chip !== undefined && (at === 0 || generationOf(s.chip) !== generationOf(shown.series[at - 1].chip ?? "")) ? <span className="text-caption font-medium text-ink-primary">{chipWords(generationOf(s.chip))}</span> : null}
                <button
                  type="button"
                  aria-pressed={only === s.key}
                  onClick={() => setOnly(only === s.key ? null : s.key)}
                  title={only === s.key ? "Show every series" : `Show ${s.name} alone`}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-md px-1 font-mono text-axis",
                    only === s.key ? "text-ink-primary" : only ? "text-muted-foreground" : "text-ink-secondary",
                  )}
                >
                  <svg viewBox="0 0 24 4" aria-hidden="true" className="w-6">
                    <line x1="0" y1="2" x2="24" y2="2" stroke={colour(s, at)} strokeWidth="1.5" strokeDasharray={dashes[at]} />
                  </svg>
                  {s.name}
                </button>
              </li>
            ))}
          </ul>
          {breaks ? (
            <p className="text-caption text-muted-foreground">
              A line breaks where a Release is not like with like with the previous qualified Release: other rows, Macs or macOS build.
            </p>
          ) : null}
          {more > 0 ? (
            <p className="text-caption text-muted-foreground">
              {moreNote ?? `${more} more in the table: a chart draws ${maxSeries} at most.`}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
