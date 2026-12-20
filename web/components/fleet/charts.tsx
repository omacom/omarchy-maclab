"use client";

import { useState, useSyncExternalStore } from "react";
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { ViewToggle } from "@/components/performance/view-toggle";
import { ChartContainer } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { clockOf, dayOf, dayTicks, latencySeries, type Span, spans, spread, stamp, stateWords } from "@/lib/fleet/charts";
import type { BootLatency, FleetTimeline } from "@/lib/fleet/types";
import { macColour } from "@/lib/mac-colour";
import { dashes } from "@/lib/performance/shape";
import { cn } from "@/lib/utils";

// drawn is false while the server renders and the page hydrates, then true.
// Recharts sizes its chart with style attributes, which the production
// policy refuses in the served page (lib/csp.ts); drawn in the browser, its
// styles are set through the DOM, which the policy lets through.
const never = () => () => {};
const useDrawn = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

type Point = { payload?: { t: number; s: number; job: string }; name?: unknown };

function Tip({ active, payload }: { active?: boolean; payload?: Point[] }) {
  const p = payload?.[0];
  if (!active || !p?.payload) return null;
  return (
    <div className="grid gap-1 rounded-md bg-popover px-3 py-2 font-mono text-data shadow-popover">
      <p className="text-ink-secondary">{stamp(p.payload.t)}</p>
      <p className="flex justify-between gap-4 text-ink-primary">
        <span>{String(p.name)}</span>
        <span>{p.payload.s} s</span>
      </p>
    </div>
  );
}

// Boot latency per Mac over time: a line per Mac in its colour, with its own
// dash and its name at its end, so that no line needs its colour to be told
// apart. The legend isolates a Mac; the table has every boot.
export function LatencyChart({ latency }: { latency: BootLatency }) {
  const [table, setTable] = useState(false);
  const [only, setOnly] = useState<string | null>(null);
  const drawn = useDrawn();
  const series = latencySeries(latency);
  const from = Date.parse(latency.from);
  const to = Date.parse(latency.to);
  const top = Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.s)));
  const ceiling = Math.max(4, Math.ceil((top * 1.1) / 4) * 4);
  // The plot is about 218 px tall; an end label wants 11 px of it.
  const perSecond = 218 / ceiling;
  const moved = spread(
    series.filter((s) => only === null || only === s.name).map((s) => ({ name: s.name, value: s.points[s.points.length - 1].s })),
    11 / perSecond,
  );
  const order = series.map((s, at) => ({ s, at })).toSorted((a, b) => Number(a.s.name === only) - Number(b.s.name === only));
  const title = "Boot latency";
  return (
    <section aria-labelledby="latency-title" className="lab-panel grid content-start gap-4 [--panel-bg:var(--panel-latency)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="latency-title" className="text-panel font-medium">
            {title}
          </h2>
          <p className="text-caption text-muted-foreground">
            Seconds from a Lab boot to the Mac answering, each boot of each Mac, {dayOf(from)} to {dayOf(to)}.
          </p>
        </div>
        <ViewToggle table={table} onChange={setTable} label={title} />
      </div>
      {series.length === 0 ? (
        <p className="text-muted-foreground">No boot to draw yet.</p>
      ) : table ? (
        <Table className="text-ui">
          <caption className="sr-only">{title}: every boot</caption>
          <TableHeader>
            <TableRow className="border-rule-grid hover:bg-transparent">
              <TableHead scope="col" className="text-ink-secondary">
                Machine
              </TableHead>
              <TableHead scope="col" className="text-ink-secondary">
                When
              </TableHead>
              <TableHead scope="col" className="text-right text-ink-secondary">
                Boot
              </TableHead>
              <TableHead scope="col" className="text-ink-secondary">
                Job
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {series.flatMap((s) =>
              s.points.map((p) => (
                <TableRow key={`${s.name}-${p.t}`} className="border-rule-grid hover:bg-transparent">
                  <TableHead scope="row" className="font-mono text-id font-normal text-ink-body">
                    {s.name}
                  </TableHead>
                  <TableCell className="font-mono text-data">{stamp(p.t)}</TableCell>
                  <TableCell className="text-right font-mono text-data">{p.s} s</TableCell>
                  <TableCell className="font-mono text-data">{p.job}</TableCell>
                </TableRow>
              )),
            )}
          </TableBody>
        </Table>
      ) : !drawn ? (
        <div className="h-64 w-full" role="figure" aria-label={`${title}, as a chart; its table has every boot`} />
      ) : (
        <>
          <ChartContainer config={{}} className="aspect-auto h-64 w-full" role="figure" aria-label={`${title}, as a chart; its table has every boot`}>
            <LineChart margin={{ top: 8, right: 72, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--rule-grid)" />
              <XAxis
                type="number"
                dataKey="t"
                domain={[from, to]}
                ticks={dayTicks(from, to)}
                tickFormatter={(t: number) => dayOf(t)}
                allowDuplicatedCategory={false}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                className="font-mono text-axis"
              />
              <YAxis
                dataKey="s"
                domain={[0, ceiling]}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                width={44}
                tickFormatter={(v: number) => `${v} s`}
                className="font-mono text-axis"
              />
              <Tooltip shared={false} cursor={{ stroke: "var(--rule-guide)", strokeDasharray: "3 3" }} isAnimationActive={false} content={<Tip />} />
              {order.map(({ s, at }) => {
                const colour = macColour(s.name).variable;
                const dim = only !== null && only !== s.name;
                const end = s.points.length - 1;
                return (
                  <Line
                    key={s.name}
                    data={s.points}
                    dataKey="s"
                    name={s.name}
                    type="linear"
                    stroke={colour}
                    strokeWidth={1.5}
                    strokeDasharray={dashes[at % dashes.length]}
                    strokeOpacity={dim ? 0.25 : 1}
                    strokeLinejoin="round"
                    dot={false}
                    activeDot={{ r: 4, fill: colour, stroke: "none" }}
                    isAnimationActive={false}
                    label={({ x, y, index }: { x?: number | string; y?: number | string; index?: number }) =>
                      index === end && !dim ? (
                        <text key={s.name} x={Number(x) + 8} y={Number(y) - (moved[s.name] ?? 0) * perSecond} dy={4} fill={colour} className="font-mono text-axis">
                          {s.name}
                        </text>
                      ) : (
                        <g key={`${s.name}-${index}`} />
                      )
                    }
                  />
                );
              })}
            </LineChart>
          </ChartContainer>
          <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label={`${title}: Macs`}>
            {series.map((s, at) => (
              <li key={s.name}>
                <button
                  type="button"
                  aria-pressed={only === s.name}
                  onClick={() => setOnly(only === s.name ? null : s.name)}
                  title={only === s.name ? "Show every Mac" : `Show ${s.name} alone`}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-md px-1 font-mono text-axis",
                    only === s.name ? "text-ink-primary" : only ? "text-muted-foreground" : "text-ink-secondary",
                  )}
                >
                  <svg viewBox="0 0 24 4" aria-hidden="true" className="w-6">
                    <line x1="0" y1="2" x2="24" y2="2" stroke={macColour(s.name).variable} strokeWidth="1.5" strokeDasharray={dashes[at % dashes.length]} />
                  </svg>
                  {s.name}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const fills: Record<Span["state"], string | undefined> = {
  busy: "var(--status-leased)",
  idle: "var(--status-idle)",
  needs_hands: "var(--status-needs-hands)",
  recovering: "var(--status-recovering)",
  unknown: undefined,
};

function Swatch({ state }: { state: Span["state"] }) {
  return (
    <svg viewBox="0 0 16 10" aria-hidden="true" className="h-2.5 w-4">
      {state === "unknown" ? (
        <rect x="0.5" y="0.5" width="15" height="9" fill="none" stroke="var(--rule-essential)" strokeDasharray="2 2" />
      ) : state === "idle" ? (
        <rect x="0.5" y="0.5" width="15" height="9" fill={fills.idle} fillOpacity={0.3} stroke={fills.idle} />
      ) : (
        <rect width="16" height="10" fill={fills[state]} />
      )}
    </svg>
  );
}

// The fleet timeline: a 10 px track per Mac over one day, busy, Needs hands
// and recovering over the idle wash, which has a full mint contour so its
// edges read; a gap is time the lab did not hear the Mac. Each interval
// says its Mac, state, start and end on hover and focus; View intervals has
// them all, Unknown included.
export function TimelineChart({ timeline }: { timeline: FleetTimeline }) {
  const [table, setTable] = useState(false);
  // The interval under the pointer or the keyboard's focus, said in words
  // under the tracks, so that a sighted keyboard user reads it too.
  const [pointed, setPointed] = useState("");
  const from = Date.parse(timeline.from);
  const to = Date.parse(timeline.to);
  const length = Math.max(1, to - from);
  const rows = timeline.macs.map((m) => ({ name: m.name, spans: spans(timeline, m.intervals) }));
  const ticks = [0, 6, 12, 18, 24];
  const title = "Fleet timeline";
  const say = (name: string, s: Span) => `${name}: ${stateWords[s.state]} from ${clockOf(s.start)} to ${s.end === to ? "24:00" : clockOf(s.end)}`;
  return (
    <section aria-labelledby="timeline-title" className="lab-panel grid content-start gap-4 [--panel-bg:var(--panel-utilisation)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="timeline-title" className="text-panel font-medium">
            {title}
          </h2>
          <p className="text-caption text-muted-foreground">Busy, idle, Needs hands and recovering, each Mac, {dayOf(from)}.</p>
        </div>
        <ViewToggle table={table} onChange={setTable} label={`${title}: View intervals`} />
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">No Mac to draw yet.</p>
      ) : table ? (
        <Table className="text-ui">
          <caption className="sr-only">{title}: every interval</caption>
          <TableHeader>
            <TableRow className="border-rule-grid hover:bg-transparent">
              <TableHead scope="col" className="text-ink-secondary">
                Machine
              </TableHead>
              <TableHead scope="col" className="text-ink-secondary">
                State
              </TableHead>
              <TableHead scope="col" className="text-ink-secondary">
                Start
              </TableHead>
              <TableHead scope="col" className="text-ink-secondary">
                End
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.flatMap((r) =>
              r.spans.map((s) => (
                <TableRow key={`${r.name}-${s.start}`} className="border-rule-grid hover:bg-transparent">
                  <TableHead scope="row" className="font-mono text-id font-normal text-ink-body">
                    {r.name}
                  </TableHead>
                  <TableCell className={s.state === "unknown" ? "text-muted-foreground" : "text-ink-body"}>{stateWords[s.state]}</TableCell>
                  <TableCell className="font-mono text-data">{stamp(s.start)}</TableCell>
                  <TableCell className="font-mono text-data">{s.end === to ? `${dayOf(s.end - 1)}, 24:00` : stamp(s.end)}</TableCell>
                </TableRow>
              )),
            )}
          </TableBody>
        </Table>
      ) : (
        <div className="grid gap-3">
          <ul className="grid gap-3" aria-label={`${title}, as tracks; View intervals has every interval`}>
            {rows.map((r) => (
              <li key={r.name} className="grid grid-cols-[5rem_1fr] items-center gap-3">
                <span className="font-mono text-axis text-ink-secondary">{r.name}</span>
                <svg viewBox={`0 0 ${length / 60_000} 10`} preserveAspectRatio="none" className="h-2.5 w-full overflow-visible" role="group" aria-label={r.name}>
                  {r.spans.map((s) => {
                    const x = (s.start - from) / 60_000;
                    const w = (s.end - s.start) / 60_000;
                    if (s.state === "unknown") return null;
                    return (
                      <rect
                        key={s.start}
                        x={x}
                        y={0}
                        width={w}
                        height={10}
                        fill={fills[s.state]}
                        fillOpacity={s.state === "idle" ? 0.3 : 1}
                        stroke={s.state === "idle" ? fills.idle : "none"}
                        strokeWidth={1}
                        vectorEffect="non-scaling-stroke"
                        tabIndex={0}
                        aria-label={say(r.name, s)}
                        onFocus={() => setPointed(say(r.name, s))}
                        onBlur={() => setPointed("")}
                        onMouseEnter={() => setPointed(say(r.name, s))}
                        onMouseLeave={() => setPointed("")}
                        className="outline-none focus-visible:stroke-ring focus-visible:stroke-2"
                      >
                        <title>{say(r.name, s)}</title>
                      </rect>
                    );
                  })}
                </svg>
              </li>
            ))}
          </ul>
          <p aria-hidden="true" className="min-h-5 font-mono text-data text-ink-primary">
            {pointed}
          </p>
          <div className="grid grid-cols-[5rem_1fr] gap-3" aria-hidden="true">
            <span />
            <div className="flex justify-between font-mono text-axis text-muted-foreground">
              {ticks.map((h) => (
                <span key={h}>{`${String(h).padStart(2, "0")}:00`}</span>
              ))}
            </div>
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-2 text-caption text-ink-secondary" aria-label={`${title}: states`}>
            {(["busy", "idle", "needs_hands", "recovering", "unknown"] as const).map((s) => (
              <li key={s} className="inline-flex items-center gap-2">
                <Swatch state={s} />
                {stateWords[s]}
                {s === "unknown" ? " (a gap: the lab did not hear the Mac)" : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
