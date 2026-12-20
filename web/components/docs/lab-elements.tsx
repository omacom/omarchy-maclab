import { Info, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { type Chart as ChartData, readChart } from "@/lib/docs/chart";
import { cn } from "@/lib/utils";
import { CopyButton } from "./copy-button";

// The lab's own elements in a docs page (lib/docs/sanitize.ts names them).

// <lab-callout kind="note|warning">: a Note, or a Warning.
export function Callout({ kind, children }: { kind?: string; children?: React.ReactNode }) {
  const warning = kind === "warning";
  const Icon = warning ? TriangleAlert : Info;
  return (
    <Alert variant={warning ? "warning" : "note"} className="my-3 max-w-(--prose-width) grid-cols-[auto_auto_1fr] text-article [&>svg]:mt-1">
      <Icon aria-hidden="true" />
      <AlertTitle>{warning ? "Warning" : "Note"}</AlertTitle>
      <AlertDescription className="col-start-3 row-start-1">{children}</AlertDescription>
    </Alert>
  );
}

// <lab-code prompt="$">: a command to type, which copies without its prompt.
export function Command({ prompt, children }: { prompt?: string; children?: React.ReactNode }) {
  const text = (Array.isArray(children) ? children.join("") : String(children ?? "")).trim();
  const lines = text.split("\n");
  return (
    <div className="my-3 flex max-w-(--prose-width) items-start gap-2 rounded-md border bg-panel-code py-1 pr-1 pl-4">
      {/* A command can be wider than the column: it scrolls, by keyboard too. */}
      <pre tabIndex={0} className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-id">
        <code>
          {lines.map((line, at) => (
            <span key={at} className="block">
              {prompt ? (
                <span aria-hidden="true" className="text-syntax-prompt select-none">
                  {prompt}{" "}
                </span>
              ) : null}
              {tokens(line)}
            </span>
          ))}
        </code>
      </pre>
      <CopyButton text={text} />
    </div>
  );
}

// The command in the command's colour, its flags in theirs.
function tokens(line: string) {
  return line.split(/(\s+)/).map((part, at) =>
    /^\s*$/.test(part) ? (
      part
    ) : (
      <span key={at} className={part.startsWith("-") ? "text-syntax-flag" : "text-syntax-command"}>
        {part}
      </span>
    ),
  );
}

// Static class names, so that the build finds each: a series' colour.
const stroke = ["stroke-chart-1", "stroke-chart-2", "stroke-chart-3", "stroke-chart-4", "stroke-chart-5", "stroke-chart-6"];
const stop = [
  "[stop-color:var(--chart-1)]",
  "[stop-color:var(--chart-2)]",
  "[stop-color:var(--chart-3)]",
  "[stop-color:var(--chart-4)]",
  "[stop-color:var(--chart-5)]",
  "[stop-color:var(--chart-6)]",
];
const series = [
  "[--series:var(--chart-1)]",
  "[--series:var(--chart-2)]",
  "[--series:var(--chart-3)]",
  "[--series:var(--chart-4)]",
  "[--series:var(--chart-5)]",
  "[--series:var(--chart-6)]",
];

// <lab-chart>: a line chart from the JSON it holds. JSON that does not parse
// or does not fit the schema is shown as a note, never as an error.
export function Chart({ json, number }: { json?: string; number?: number }) {
  const chart = readChart(json ?? "");
  if (!chart) {
    return (
      <p role="note" className="my-3 max-w-(--prose-width) rounded-md border px-3 py-2 text-article text-ink-secondary">
        A chart is not shown here: its data does not fit the chart schema.
      </p>
    );
  }
  return <LineChart chart={chart} id={`_chart-${number ?? 0}`} />;
}

const width = 480;
const height = 200;
const left = 56;
const right = 16;
const top = 12;
const bottom = 28;

function LineChart({ chart, id }: { chart: ChartData; id: string }) {
  const values = chart.series.flatMap((line) => line.points.map(([, value]) => value));
  let low = Math.min(...values);
  let high = Math.max(...values);
  if (low === high) {
    low -= 1;
    high += 1;
  }
  const pad = (high - low) * 0.1;
  low -= pad;
  high += pad;
  const longest = chart.series.reduce((a, b) => (b.points.length > a.points.length ? b : a));
  const steps = Math.max(longest.points.length - 1, 1);
  const x = (at: number) => left + ((width - left - right) * at) / steps;
  const y = (value: number) => top + ((height - top - bottom) * (high - value)) / (high - low);
  const unit = chart.unit ? ` ${chart.unit}` : "";
  const ticks = [0, 1, 2, 3, 4].map((n) => low + ((high - low) * n) / 4);
  const labelEvery = Math.max(1, Math.ceil(longest.points.length / 6));
  const colourOf = (at: number) => (chart.series[at].colour ?? at + 1) - 1;
  const caption = `${id}-caption`;

  return (
    <figure className="my-4 grid max-w-(--prose-width) gap-2 rounded-md border bg-panel-article-chart p-4">
      <figcaption id={caption} className="font-mono text-caption text-ink-secondary">
        {chart.title}
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={caption} className="h-auto w-full">
        <defs>
          {chart.series.length === 1 ? (
            <linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopOpacity="0.1" className={stop[colourOf(0)]} />
              <stop offset="100%" stopOpacity="0" className={stop[colourOf(0)]} />
            </linearGradient>
          ) : null}
        </defs>
        {ticks.map((tick) => (
          <g key={tick.toFixed(6)}>
            <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} className="stroke-rule-grid" />
            <text x={left - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle" className="fill-muted-foreground font-mono text-axis">
              {`${tick.toFixed(1)}${unit}`}
            </text>
          </g>
        ))}
        {longest.points.map(([label], at) =>
          at % labelEvery === 0 ? (
            <text key={at} x={x(at)} y={height - 8} textAnchor="middle" className="fill-muted-foreground font-mono text-axis">
              {label}
            </text>
          ) : null,
        )}
        {chart.series.length === 1 ? (
          <path
            d={`M${x(0)},${height - bottom} ${chart.series[0].points.map(([, value], at) => `L${x(at)},${y(value)}`).join(" ")} L${x(chart.series[0].points.length - 1)},${height - bottom} Z`}
            fill={`url(#${id}-area)`}
          />
        ) : null}
        {chart.series.map((line, at) => (
          <polyline
            key={at}
            points={line.points.map(([, value], n) => `${x(n)},${y(value)}`).join(" ")}
            fill="none"
            strokeWidth="1.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            className={stroke[colourOf(at)]}
          />
        ))}
        {/* Under the pointer, a point says what it is; the table below says it to everyone. */}
        {chart.series.map((line, at) =>
          line.points.map(([label, value], n) => (
            <circle key={`${at}-${n}`} cx={x(n)} cy={y(value)} r="6" fill="transparent">
              <title>{`${line.name}  ${label}  ${value}${unit}`}</title>
            </circle>
          )),
        )}
        {chart.series.map((line, at) => {
          const last = line.points.length - 1;
          return (
            <circle
              key={at}
              cx={x(last)}
              cy={y(line.points[last][1])}
              r="4"
              pointerEvents="none"
              className={cn("lab-point", series[colourOf(at)])}
            />
          );
        })}
      </svg>
      {chart.series.length > 1 ? (
        <ul className="flex flex-wrap gap-4 font-mono text-axis text-ink-secondary">
          {chart.series.map((line, at) => (
            <li key={at} className="flex items-center gap-2">
              <svg viewBox="0 0 12 2" aria-hidden="true" className="w-3">
                <line x1="0" x2="12" y1="1" y2="1" strokeWidth="2" className={stroke[colourOf(at)]} />
              </svg>
              {line.name}
            </li>
          ))}
        </ul>
      ) : null}
      <table className="sr-only">
        <caption>{chart.title}</caption>
        <thead>
          <tr>
            <th scope="col">Series</th>
            <th scope="col">At</th>
            <th scope="col">Value</th>
          </tr>
        </thead>
        <tbody>
          {chart.series.flatMap((line, at) =>
            line.points.map(([label, value], n) => (
              <tr key={`${at}-${n}`}>
                <td>{line.name}</td>
                <td>{label}</td>
                <td>{`${value}${unit}`}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </figure>
  );
}
