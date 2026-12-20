import { type Series, segments, type Way } from "@/lib/performance/shape";
import type { PerfFigureView } from "@/lib/performance/types";
import { cn } from "@/lib/utils";

// labd's colour of a figure against macOS (spec section 22), in the
// design's colours. The figure is always printed beside it.
const perfColours: Record<string, { fill: string; text: string }> = {
  green: { fill: "fill-result-passed", text: "text-result-passed" },
  grey: { fill: "fill-bar-fill", text: "text-ink-body" },
  yellow: { fill: "fill-result-partial", text: "text-result-partial" },
  orange: { fill: "fill-chart-6", text: "text-chart-6" },
  red: { fill: "fill-result-failed", text: "text-result-failed" },
  none: { fill: "fill-bar-track", text: "text-muted-foreground" },
};

export function perfColour(word: string) {
  return perfColours[word] ?? perfColours.none;
}

// The legend of those colours, in words.
export function PerfLegend() {
  const items: [string, string][] = [
    ["green", "Faster than macOS"],
    ["grey", "Within the benchmark's tolerance"],
    ["yellow", "85% and over"],
    ["orange", "60% to 85%"],
    ["red", "Under 60%"],
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-secondary" aria-label="Colours">
      {items.map(([c, words]) => (
        <li key={c} className="inline-flex items-center gap-2">
          <svg viewBox="0 0 8 8" aria-hidden="true" className="size-2">
            <rect width="8" height="8" rx="1" className={perfColour(c).fill} />
          </svg>
          {words}
        </li>
      ))}
    </ul>
  );
}

// A bar of a percent of macOS, to 150% against a tick at 100%, as labd's
// figure gives it.
export function FigureBar({ f, className }: { f: PerfFigureView; className?: string }) {
  return (
    <svg viewBox="0 0 150 4" preserveAspectRatio="none" aria-hidden="true" className={cn("h-1 w-24", className)}>
      <rect width="150" height="4" className="fill-bar-track" />
      {f.Has ? <rect width={f.Width} height="4" className={perfColour(f.Colour).fill} /> : null}
      <line x1="100" x2="100" y1="0" y2="4" className="stroke-ink-primary" strokeWidth="1" />
    </svg>
  );
}

// A 4 px bar from a common zero, against the largest value shown.
export function Bar({ value, max, className }: { value: number | null; max: number; className?: string }) {
  return (
    <svg viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true" className={cn("h-1 w-full min-w-16", className)}>
      <rect width="100" height="4" className="fill-bar-track" />
      {value !== null && max > 0 ? <rect width={Math.max(0, (100 * value) / max)} height="4" className="fill-bar-fill" /> : null}
    </svg>
  );
}

const ways: Record<Way, string> = { better: "text-result-passed", worse: "text-result-failed", same: "text-ink-body" };

// A change keeps its sign, and says its way in words for a screen reader.
export function Change({ text, way }: { text: string; way: Way | null }) {
  return (
    <span className={cn("font-mono text-data whitespace-nowrap", way ? ways[way] : "text-muted-foreground")}>
      {text}
      {way && way !== "same" ? <span className="sr-only">, {way}</span> : null}
    </span>
  );
}

// A series across Releases, small: each run of joined values its own
// stroke, a lone value a point, so a gap or a change of basis stays one.
// Its figures are in the chart's table.
export function Sparkline({ series, className }: { series: Pick<Series, "values" | "joined">; className?: string }) {
  const got = series.values.filter((v): v is number => v !== null);
  if (got.length === 0) return <span className={cn("inline-block h-6 w-24", className)} aria-hidden="true" />;
  const lo = Math.min(...got);
  const span = Math.max(...got) - lo || 1;
  const n = Math.max(series.values.length - 1, 1);
  const at = (i: number) => [(96 * i) / n, 23 - (22 * ((series.values[i] as number) - lo)) / span] as const;
  return (
    <svg viewBox="0 0 96 24" aria-hidden="true" className={cn("h-6 w-24 shrink-0 overflow-visible", className)}>
      {segments(series).map(([first, last]) =>
        first === last ? (
          <circle key={first} cx={at(first)[0]} cy={at(first)[1]} r="1.5" className="fill-chart-1" />
        ) : (
          <polyline
            key={first}
            points={Array.from({ length: last - first + 1 }, (_, i) => at(first + i).join(",")).join(" ")}
            fill="none"
            strokeWidth="1"
            strokeLinejoin="round"
            className="stroke-chart-1"
          />
        ),
      )}
    </svg>
  );
}
