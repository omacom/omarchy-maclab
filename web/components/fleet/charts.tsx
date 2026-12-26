"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { ViewToggle } from "@/components/performance/view-toggle";
import { BrowserChart } from "@/components/browser-chart";
import { ChipHeading, ChipRow, chipWords } from "@/components/chip-head";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { byChip } from "@/lib/chips";
import { bootDays, type BootRow, bootRows, bootTicks, dayOf, type Span, spans, stamp, stateWords, timelineTicks } from "@/lib/fleet/charts";
import type { BootLatency, FleetTimeline } from "@/lib/fleet/types";

const layout = "grid grid-cols-1 items-center gap-x-3 @min-[30rem]:grid-cols-[14rem_minmax(0,1fr)]";
const trackRow = layout + " min-h-11 content-center gap-y-1 w-full text-left";
const nameClass = "font-mono text-axis text-ink-secondary [overflow-wrap:anywhere]";
const colour = "var(--chart-1)";
const seconds = (s: number) => `${Math.round(s)} s`;
const countOf = (n: number) => n === 1 ? "1 boot" : `${n} boots`;
const columns = "grid grid-cols-[minmax(0,1fr)_4.5rem_3rem] items-center font-mono";

function Chevron() {
  return (
    <svg aria-hidden="true" width="10" height="24" className="shrink-0" fill={colour}>
      <path d="M0 7H3V5L10 12L3 19V17H0Z" opacity=".6" />
    </svg>
  );
}

function BootKey() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-secondary">
      <span className="inline-flex items-center gap-2">
        <svg aria-hidden="true" width="22" height="12"><rect width="22" height="10" y="1" rx="3" fill={colour} opacity=".35" /></svg>
        Middle 80%
      </span>
      <span className="inline-flex items-center gap-2">
        <svg aria-hidden="true" width="6" height="16"><path d="M3 0v16" stroke={colour} strokeWidth="2" /></svg>
        Median
      </span>
      <span className="inline-flex items-center gap-2">
        <svg aria-hidden="true" width="10" height="10"><circle cx="5" cy="5" r="4" fill={colour} /></svg>
        Latest boot
      </span>
      <span className="inline-flex items-center gap-2">
        <Chevron />
        Past the last tick
      </span>
      <span>Under five boots, a dot for each boot on the scale.</span>
    </div>
  );
}

function figures({ stats, count }: BootRow) {
  if (!stats) return "No boots";
  const { median, low, high, latest, slowest } = stats;
  return `median ${seconds(median)}, middle 80% ${seconds(low)} to ${seconds(high)}, latest ${seconds(latest.seconds)} on ${stamp(latest.t)}, slowest ${seconds(slowest.seconds)} on ${stamp(slowest.t)}, ${countOf(count)}`;
}

function Track({ row, ticks }: { row: BootRow; ticks: number[] }) {
  const end = ticks.at(-1)!;
  const { stats, boots, count } = row;
  if (!stats) return <span className="text-caption text-muted-foreground">No boots</span>;
  const { low, high, median, latest } = stats;
  const pastEnd = count < 5 ? stats.slowest.seconds > end : high > end;
  const position = (s: number) => Math.min(s / end, 1) * 100;
  const x = (s: number) => `${position(s)}%`;
  return (
    <span className={columns + " text-data"}>
      <svg aria-hidden="true" className="h-6 w-full min-w-0 overflow-visible" fill={colour}>
        {ticks.map(m => <line key={m} x1={x(m)} x2={x(m)} y1="-10" y2="34" stroke="var(--rule-grid)" />)}
        <line x2="100%" y1="12" y2="12" stroke="var(--rule-grid)" />
        {count >= 5 && <rect x={x(low)} y="7" width={`${position(high) - position(low)}%`} height="10" rx="3" opacity=".35" />}
        <line x1={x(median)} x2={x(median)} y1="3" y2="21" stroke={colour} strokeWidth="2" />
        {(count < 5 ? boots : [latest]).map((b, i) =>
          b.seconds <= end && <circle key={i} cx={x(b.seconds)} cy="12" r="4" stroke="var(--panel-latency)" />
        )}
      </svg>
      <span className="flex items-center gap-1 text-right text-axis text-ink-primary">
        {pastEnd && <Chevron />}
        {latest.seconds > end && <span className="ml-auto [overflow-wrap:anywhere]">{seconds(latest.seconds)} →</span>}
      </span>
      <span className="text-right text-ink-primary">{seconds(median)}</span>
    </span>
  );
}

type Day = ReturnType<typeof bootDays>[number];

function dayLabel(d: Day) {
  return d.stats ? `${dayOf(d.t)}, median ${seconds(d.stats.median)}, slowest ${seconds(d.stats.slowest.seconds)}, ${countOf(d.count)}` : `${dayOf(d.t)}, no boots`;
}

function Daily({ row, latency }: { row: BootRow; latency: BootLatency }) {
  if (!row.stats) return null;
  const { median, low, high, latest, slowest } = row.stats;
  const days = bootDays(latency, row);
  const ticks = bootTicks(days, true);
  const end = ticks.at(-1)!;
  const data = days.map(d => ({ ...d, point: d.median === null ? null : Math.min(d.median, end), high: d.peak === null ? null : Math.min(d.peak, end) }));
  return (
    <>
      <BrowserChart config={{}} className="aspect-auto h-80 w-full min-w-0 focus-within:ring-1" role="figure" aria-label={`${row.name}, daily median and slowest boots`}>
        <LineChart data={data} margin={{ top: 12, right: 12 }}>
          <CartesianGrid vertical={false} stroke="var(--rule-grid)" />
          <XAxis dataKey="t" tickFormatter={dayOf} tickLine={false} axisLine={false} minTickGap={20} className="font-mono text-axis" />
          <YAxis domain={[ticks[0], end]} ticks={ticks} interval={0} width={42} tickFormatter={seconds} tickLine={false} axisLine={false} className="font-mono text-axis" />
          <Tooltip isAnimationActive={false} content={({ active, payload }) => {
            const d: Day | undefined = payload?.[0]?.payload;
            return active && d ? <p className="max-w-36 rounded-md bg-popover p-2 font-mono text-data text-ink-primary shadow-popover">{dayLabel(d)}</p> : null;
          }} />
          <Line dataKey="point" name="Median" stroke={colour} strokeWidth={1.5} connectNulls={false} isAnimationActive={false}
            dot={({ cx, cy, index, payload }) => {
              if (cy == null || cx == null) return <g key={index} />;
              return payload.median > end ? <path key={index} d={`M${cx} ${cy}l-4 6h8Z`} fill={colour} /> : <circle key={index} cx={cx} cy={cy} r={3} fill={colour} />;
            }} />
          <Line dataKey="high" name="Slowest" stroke="none" activeDot={false} isAnimationActive={false}
            dot={({ cx, cy, index, payload }) => {
              if (cy == null || cx == null) return <g key={index} />;
              return payload.peak > end ? <path key={index} d={`M${cx} ${cy}l-4 6h8Z`} stroke={colour} fill="none" /> :
                <circle key={index} cx={cx} cy={cy} r={3} stroke={colour} fill="none" />;
            }} />
        </LineChart>
      </BrowserChart>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-secondary">
        <span className="inline-flex items-center gap-2">
          <svg aria-hidden="true" width="10" height="10"><circle cx="5" cy="5" r="3" fill={colour} /></svg>
          Daily median (Brisbane)
        </span>
        <span className="inline-flex items-center gap-2">
          <svg aria-hidden="true" width="10" height="10"><circle cx="5" cy="5" r="3" stroke={colour} fill="none" /></svg>
          Slowest boot over 1.5 × median
        </span>
        <span className="inline-flex items-center gap-2">
          <svg aria-hidden="true" width="10" height="10"><path d="M5 2L1 8H9Z" fill={colour} /></svg>
          Above scale
        </span>
      </div>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 border-t border-rule-grid pt-4 text-caption text-ink-secondary [&_dd]:font-mono [&_dd]:text-data [&_dd]:text-ink-body">
        <dt>Typical (median)</dt><dd>{seconds(median)}</dd>
        <dt>Middle 80%</dt><dd>{seconds(low)} to {seconds(high)}</dd>
        <dt>Latest</dt><dd>{seconds(latest.seconds)} on {stamp(latest.t)}</dd>
        <dt>Slowest</dt><dd>{seconds(slowest.seconds)} on {stamp(slowest.t)}</dd>
        <dt>Boots</dt><dd>{row.count}</dd>
      </dl>
      <ul className="sr-only">{days.map(d => <li key={d.t}>{dayLabel(d)}</li>)}</ul>
    </>
  );
}

function Boots({ row }: { row: BootRow }) {
  const [limit, setLimit] = useState(50);
  return (
    <>
      <Table className="table-fixed font-mono text-data [&_td]:whitespace-normal [&_td]:[overflow-wrap:anywhere]">
        <caption className="sr-only">{row.name}, newest boot first</caption>
        <TableHeader><TableRow><TableHead scope="col">When</TableHead><TableHead scope="col">Boot</TableHead><TableHead scope="col">Job</TableHead></TableRow></TableHeader>
        <TableBody>
          {row.boots.slice(0, limit).map(b => (
            <TableRow key={b.job}><TableCell>{stamp(b.t)}</TableCell><TableCell>{seconds(b.seconds)}</TableCell><TableCell>{b.job}</TableCell></TableRow>
          ))}
        </TableBody>
      </Table>
      <p role="status" className="text-caption text-ink-secondary">{Math.min(limit, row.count)} of {countOf(row.count)}</p>
      {limit < row.count && <button type="button" className="min-h-11 text-link" onClick={() => setLimit(limit + 50)}>Show {Math.min(50, row.count - limit)} more boots</button>}
    </>
  );
}

export function LatencyChart({ latency, chips = {} }: { latency: BootLatency; chips?: Record<string, string> }) {
  const [table, setTable] = useState(false);
  const [only, setOnly] = useState<string | null>(null);
  const [pointed, setPointed] = useState("");
  const rows = useMemo(() => bootRows(latency), [latency]);
  const groups = byChip(rows, r => chips[r.name] ?? "");
  const focused = rows.find(r => r.name === pointed);
  const selected = rows.find(r => r.name === only && r.stats);
  const ticks = bootTicks(rows);
  if (only !== null && !selected) setOnly(null);
  const returning = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const detail = useCallback((panel: HTMLDivElement | null) => {
    if (!panel) return;
    return () => {
      if (!returning.current && panel.contains(document.activeElement)) heading.current?.focus();
    };
  }, []);
  const choose = (row: BootRow) => ({
    type: "button" as const,
    "aria-expanded": false,
    disabled: !row.stats,
    onClick: () => { setPointed(""); setOnly(row.name); },
    ref: (button: HTMLButtonElement | null) => {
      if (button && returning.current === row.name) {
        returning.current = null;
        button.focus();
      }
    },
  });
  return (
    <section aria-labelledby="latency-title" className={"lab-panel @container grid min-w-0 grid-cols-1 content-start gap-4 lg:row-span-2 [--panel-bg:var(--panel-latency)] " + (selected ? "self-start" : "lg:grid-rows-subgrid")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 ref={heading} tabIndex={-1} id="latency-title" className="text-panel font-medium">Boot latency</h2>
          <p className="text-caption text-muted-foreground">Lab boot to the Mac answering, {dayOf(Date.parse(latency.from))} to {dayOf(Date.parse(latency.to))}.</p>
        </div>
        <ViewToggle table={table} onChange={value => { setPointed(""); setTable(value); }} label="Boot latency" />
      </div>
      {!rows.length ? <p className="text-muted-foreground">No boot to draw yet.</p> : selected ? (
        <div key="detail" ref={detail} className="grid min-w-0 grid-cols-1 content-start gap-3">
          <button type="button" autoFocus aria-expanded="true" className="min-h-11 justify-self-start text-link" onClick={() => {
            returning.current = selected.name;
            setOnly(null);
          }}>← Every Mac<span className="sr-only">, close {selected.name}</span></button>
          <h3 className="font-mono text-id [overflow-wrap:anywhere]">{selected.name}</h3>
          {table ? <Boots row={selected} /> : <Daily row={selected} latency={latency} />}
        </div>
      ) : table ? (
        <Table className="table-fixed text-caption">
          <caption className="sr-only">Boot latency by Mac</caption>
          <TableHeader><TableRow><TableHead scope="col" className="w-2/5">Mac</TableHead><TableHead scope="col">Boots</TableHead></TableRow></TableHeader>
          {groups.map(([chip, group]) => (
            <TableBody key={chip}>
              <ChipRow chip={chip} columns={2} />
              {group.map(r => (
                <TableRow key={r.name}>
                  <TableHead scope="row" className="whitespace-normal"><button {...choose(r)} className="min-h-11 text-left font-mono text-id text-link [overflow-wrap:anywhere]">{r.name}</button></TableHead>
                  <TableCell className="whitespace-normal text-ink-secondary">{figures(r)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          ))}
        </Table>
      ) : (
        <div className="grid min-w-0 grid-cols-1 content-start gap-3">
          <ul aria-label="Boot latency by Mac" className="grid gap-4">
            {groups.map(([chip, group]) => (
              <li key={chip} className="border-t border-rule-grid pt-3 first:border-t-0 first:pt-0">
                <ChipHeading chip={chip} />
                <ul aria-label={chipWords(chip)}>
                  {group.map(r => {
                    return (
                      <li key={r.name}>
                        <button {...choose(r)} className={trackRow + " rounded-md enabled:hover:bg-accent enabled:focus-visible:bg-accent"}
                          onFocus={() => setPointed(r.name)} onBlur={() => setPointed("")}
                          onMouseEnter={() => setPointed(r.name)} onMouseLeave={() => setPointed("")}>
                          <span className={nameClass}>{r.name}</span>
                          <span className="sr-only">, {figures(r)}</span>
                          <span aria-hidden="true"><Track row={r} ticks={ticks} /></span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
          <div className={layout} aria-hidden="true">
            <span className="hidden @min-[30rem]:block" />
            <div className={columns + " text-axis text-muted-foreground"}>
              <svg className="h-5 w-full min-w-0 overflow-visible fill-current">
                {ticks.map((tick, i) => (
                  <text key={tick} x={`${100 * tick / ticks.at(-1)!}%`} y="14" textAnchor={i ? "middle" : "start"}>
                    {i === ticks.length - 1 ? seconds(tick) : tick}
                  </text>
                ))}
              </svg>
            </div>
          </div>
          <p aria-hidden="true" className="min-h-5 font-mono text-data text-ink-primary [overflow-wrap:anywhere]">{focused && `${focused.name}, ${figures(focused)}`}</p>
          <BootKey />
        </div>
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

// One contour per stretch the lab heard the Mac. Paint in order of
// severity so a widened mark can never hide a more serious neighbour.
function TrackPaint({ intervals, from, pixel }: { intervals: Span[]; from: number; pixel: number }) {
  const runs: Span[][] = [];
  for (const span of intervals) {
    if (span.state === "unknown") continue;
    const last = runs.at(-1);
    if (last && span.start - last.at(-1)!.end < pixel) last.push(span);
    else runs.push([span]);
  }
  const x = (time: number) => (time - from) / 60_000;
  return runs.map(run => {
    const left = run[0].start;
    const right = run.at(-1)!.end;
    const inset = right - left > pixel ? pixel / 2 : 0;
    return (
      <g key={left} aria-hidden="true" pointerEvents="none">
        <rect x={x(left + inset)} y={0.5} width={(right - left - 2 * inset) / 60_000} height={9}
          fill={fills.idle} fillOpacity={0.3} stroke={inset ? fills.idle : "none"} vectorEffect="non-scaling-stroke" />
        {(["busy", "recovering", "needs_hands"] as const).map(state => {
          const marks = run.filter(s => s.state === state);
          return marks.map((s, i) => {
            // Keep the true duty cycle when short marks repeat within two pixels.
            const before = marks[i - 1];
            const after = marks[i + 1];
            const repeated = (before && s.start - before.end <= 2 * pixel) || (after && after.start - s.end <= 2 * pixel);
            const width = Math.max(s.end - s.start, repeated ? 0 : pixel);
            const centered = (s.start + s.end - width) / 2;
            const start = width > right - left ? centered : Math.max(left, Math.min(right - width, centered));
            return <rect key={s.start} x={x(start)} width={width / 60_000} height={10} fill={fills[state]} />;
          });
        })}
      </g>
    );
  });
}

// The fleet timeline: a 10 px track per Mac over the last 24 hours, busy, Needs hands
// and recovering over the idle wash, which has a full mint contour so its
// edges read; a gap is time the lab did not hear the Mac. Each interval
// says its Mac, state, start and end on hover and focus; View intervals has
// them all, Unknown included.
export function TimelineChart({ timeline, chips = {} }: { timeline: FleetTimeline; chips?: Record<string, string> }) {
  const [table, setTable] = useState(false);
  // The interval under the pointer or the keyboard's focus, said in words
  // under the tracks, so that a sighted keyboard user reads it too.
  const [pointed, setPointed] = useState("");
  const from = Date.parse(timeline.from);
  const to = Date.parse(timeline.to);
  const length = Math.max(1, to - from);
  const rows = timeline.macs.map((m) => ({ name: m.name, spans: spans(timeline, m.intervals) }));
  const groups = byChip(rows, (r) => chips[r.name] ?? "");
  const now = useRef<SVGTextElement>(null);
  const [width, setWidth] = useState(36);
  const [pixels, setPixels] = useState(320);
  useLayoutEffect(() => {
    const label = now.current;
    const axis = label?.ownerSVGElement;
    if (!label?.getComputedTextLength || !axis) return;
    const measure = () => {
      const ch = label.getComputedTextLength() / 3;
      if (ch <= 0) return;
      const pixels = axis.getBoundingClientRect().width;
      if (pixels <= 0) return;
      setPixels(pixels);
      setWidth(pixels / ch);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(axis);
    observer.observe(label);
    return () => observer.disconnect();
  }, [table, rows.length]);
  const ticks = timelineTicks(from, to, width);
  const title = "Fleet timeline";
  const endOf = (s: Span) => s.end === to ? "now" : stamp(s.end);
  const say = (name: string, s: Span) => `${name}: ${stateWords[s.state]} from ${stamp(s.start)} to ${endOf(s)}`;
  return (
    <section aria-labelledby="timeline-title" className="lab-panel @container grid min-w-0 grid-cols-1 content-start gap-4 lg:row-span-2 lg:grid-rows-subgrid [--panel-bg:var(--panel-utilisation)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="timeline-title" className="text-panel font-medium">
            {title}
          </h2>
          <p className="text-caption text-muted-foreground">Last 24 hours, {stamp(from)} to {stamp(to)} (Brisbane).</p>
        </div>
        <ViewToggle table={table} onChange={setTable} label={`${title}: View intervals`} />
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">No Mac to draw yet.</p>
      ) : table ? (
        <Table className="table-fixed text-ui [overflow-wrap:anywhere] [&_td]:whitespace-normal [&_th]:whitespace-normal @max-[26rem]:text-axis @max-[26rem]:[&_td]:px-1 @max-[26rem]:[&_th]:px-1">
          <caption className="sr-only">{title}: every interval</caption>
          <TableHeader>
            <TableRow className="border-rule-grid hover:bg-transparent">
              <TableHead scope="col" className="text-ink-secondary">
                Mac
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
          {groups.map(([chip, group]) => (
            <TableBody key={chip}>
              <ChipRow chip={chip} columns={4} />
              {group.flatMap((r) =>
                r.spans.map((s) => (
                  <TableRow key={`${r.name}-${s.start}`} className="border-rule-grid hover:bg-transparent">
                    <TableHead scope="row" className="font-mono text-id font-normal text-ink-body [overflow-wrap:anywhere]">
                      {r.name}
                    </TableHead>
                    <TableCell className={s.state === "unknown" ? "text-muted-foreground" : "text-ink-body"}>{stateWords[s.state]}</TableCell>
                    <TableCell className="font-mono text-data">{stamp(s.start)}</TableCell>
                    <TableCell className="font-mono text-data">{endOf(s)}</TableCell>
                  </TableRow>
                )),
              )}
            </TableBody>
          ))}
        </Table>
      ) : (
        <div className="grid grid-cols-1 content-start gap-3">
          <ul aria-label={`${title}, as tracks; View intervals has every interval`} className="grid gap-4">
            {groups.map(([chip, group]) => (
              <li key={chip} className="border-t border-rule-grid pt-3 first:border-t-0 first:pt-0">
                <ChipHeading chip={chip} />
                <ul aria-label={chipWords(chip)}>
                  {group.map((r) => (
                    <li key={r.name} className={trackRow}>
                      <span className={nameClass}>{r.name}</span>
                      <svg viewBox={`0 0 ${length / 60_000} 10`} preserveAspectRatio="none" className="h-2.5 w-full min-w-0 overflow-visible" role="group" aria-label={r.name}>
                        {ticks.map(({ t }) => {
                          const x = (t - from) / 60_000;
                          return <line key={t} x1={x} x2={x} y1="-4" y2="14" stroke="var(--rule-grid)" vectorEffect="non-scaling-stroke" aria-hidden="true" />;
                        })}
                        <TrackPaint intervals={r.spans} from={from} pixel={length / pixels} />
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
                              fill="transparent"
                              stroke="none"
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
              </li>
            ))}
          </ul>
          <div className={layout} aria-hidden="true">
            <span className="hidden @min-[30rem]:block" />
            <svg className="h-9 w-full min-w-0 fill-current font-mono text-axis text-muted-foreground">
              {ticks.map(({ t, clock, date, x, anchor }) => (
                <g key={t} textAnchor={anchor}>
                  <text x={`${100 * x / width}%`} y="13">{clock}</text>
                  {date && <text x={`${100 * x / width}%`} y="28">{date}</text>}
                </g>
              ))}
              <text ref={now} x="100%" y="13" textAnchor="end">now</text>
            </svg>
          </div>
          <p aria-hidden="true" className="min-h-5 font-mono text-data text-ink-primary [overflow-wrap:anywhere]">{pointed}</p>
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
