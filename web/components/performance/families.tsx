import { perfColour } from "./colours";
import Link from "@/components/link";
import { byChip } from "@/lib/chips";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { configKey, figure, heatBand } from "@/lib/performance/shape";
import type { PerfExport, PerfExportConfig, PerfFamilyView } from "@/lib/performance/types";
import { cn } from "@/lib/utils";

// The design's heat bands, written out for the build to find.
const heat = ["", "bg-heat-1", "bg-heat-2", "bg-heat-3", "bg-heat-4", "bg-heat-5"];

const scores = ["≤79", "80–84", "85–89", "90–94", "≥95"];
const judgement: Record<string, string> = {
  grey: "Within tolerance", green: "Faster than macOS",
  yellow: "Slower than macOS", orange: "Slower than macOS", red: "Slower than macOS",
};

function Cell({ v, colour }: { v: number | null | undefined; colour?: string }) {
  if (v === null || v === undefined) {
    return <TableCell className="text-center font-mono text-data text-muted-foreground">—</TableCell>;
  }
  return (
    <TableCell title={colour && judgement[colour]} aria-label={[figure(v), colour && judgement[colour]].filter(Boolean).join(", ")}
      className={cn("text-center font-mono text-data text-heat-ink", heat[heatBand(v)])}>
      {figure(v)}
      {colour && judgement[colour] && (
        <svg viewBox="0 0 8 8" aria-hidden="true" className="ml-1 inline size-2">
          <circle cx="4" cy="4" r="4" className={perfColour(colour).fill} />
        </svg>
      )}
    </TableCell>
  );
}

// labd's families under their chip's generation: M1 with its Pro, Max and
// Ultra. Each family's Count ends with how many Configurations have runs.
function generations(families: PerfFamilyView[]) {
  return byChip(families, (f) => f.Name).map(([name, of]) => {
    const rows = of.flatMap((f) => f.Rows ?? []);
    const runs = of.reduce((n, f) => n + Number(/(\d+) with runs$/.exec(f.Count)?.[1] ?? 0), 0);
    return { name, rows, count: `${rows.length} ${rows.length === 1 ? "Configuration" : "Configurations"} · ${runs} with runs`, open: of.some((f) => f.Open) };
  });
}

// Every Configuration, generation by generation: its Macs, its macOS
// result and coverage, and its Overall and categories as a heatmap with
// every figure printed. A Configuration with no figures says why.
export function Families({
  families,
  categories,
  current,
}: {
  families: PerfFamilyView[];
  categories: string[];
  current: PerfExport | null;
}) {
  const byKey = new Map<string, PerfExportConfig>();
  for (const c of current?.configurations ?? []) byKey.set(configKey(c), c);
  return (
    <section aria-labelledby="families-title" className="lab-panel grid min-w-0 content-start gap-4 [--panel-bg:var(--panel-results)]">
      <div className="grid gap-1">
        <h2 id="families-title" className="text-panel font-medium">
          Matched macOS results and coverage
        </h2>
        <p className="text-caption text-muted-foreground">
          Each Configuration&apos;s Macs against macOS on the same Macs, as a percent of the macOS version named.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-caption text-ink-secondary">
        Background by rounded score (%)
        <ul aria-label="Heatmap scores" className="flex flex-wrap gap-px">
          {scores.map((score, i) => (
            <li key={score} className={cn("px-2 py-1 font-mono text-heat-ink", heat[i + 1])}>{score}</li>
          ))}
        </ul>
        Dots show the lab’s judgement.
      </div>
      {generations(families).map((fam) => (
        <details key={fam.name} open={fam.open} className="group grid gap-2">
          <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 py-1 text-ui">
            <span className="font-medium text-ink-primary">{fam.name}</span>
            <span className="text-caption text-muted-foreground">{fam.count}</span>
          </summary>
          <Table className="text-ui">
            <TableHeader>
              <TableRow className="border-rule-grid hover:bg-transparent">
                <TableHead scope="col" className="text-ink-secondary">
                  Configuration
                </TableHead>
                <TableHead scope="col" className="text-ink-secondary">
                  Macs
                </TableHead>
                <TableHead scope="col" className="text-ink-secondary">
                  macOS
                </TableHead>
                <TableHead scope="col" className="text-right text-ink-secondary">
                  Coverage
                </TableHead>
                <TableHead scope="col" className="text-center text-ink-secondary">
                  Overall
                </TableHead>
                {categories.map((c) => (
                  <TableHead key={c} scope="col" className="text-center text-ink-secondary">
                    {c}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {fam.rows.map((row) => {
                const c = row.Href ? byKey.get(row.Href.replace(/^\/performance\//, "").split("?")[0]) : undefined;
                const head = c?.headline;
                return (
                  <TableRow key={`${row.Board}-${row.Cores}`} className="border-rule-grid hover:bg-transparent">
                    <TableHead scope="row" className="font-normal whitespace-normal">
                      {row.Href ? (
                        <Link href={row.Href} className="text-ink-body hover:text-link-hover">
                          {row.Name}
                        </Link>
                      ) : (
                        <span className="text-ink-body">{row.Name}</span>
                      )}
                      <span className="block font-mono text-axis text-muted-foreground">
                        {row.Board}
                        {row.Cores ? ` · ${row.Cores}` : ""}
                      </span>
                    </TableHead>
                    <TableCell className="text-caption text-ink-secondary">
                      {row.Kinds}
                      {row.VolunteerOnly ? <span className="block text-muted-foreground">Volunteer only</span> : null}
                      {row.SSD ? <span className="block text-muted-foreground">SSD {row.SSD}</span> : null}
                    </TableCell>
                    <TableCell className="text-caption text-ink-secondary">
                      {head ? (
                        <>
                          {head.macos_version}
                          <span className="block text-muted-foreground">
                            {head.macs_paired} {head.macs_paired === 1 ? "Mac" : "Macs"} paired
                          </span>
                        </>
                      ) : (
                        row.MacOS || "—"
                      )}
                    </TableCell>
                    {head ? (
                      <>
                        <TableCell className="text-right font-mono text-data text-ink-body">
                          {head.coverage.measured} of {head.coverage.rows}
                        </TableCell>
                        <Cell colour={row.Overall.Colour} v={head.overall} />
                        {categories.map((name, i) => (
                          <Cell key={name} colour={row.Categories?.[i].Colour} v={head.categories?.find((x) => x.name === name)?.figure} />
                        ))}
                      </>
                    ) : (
                      <TableCell colSpan={categories.length + 2} className="whitespace-normal text-muted-foreground">
                        {row.Waiting || "Not measured on this Release."}
                        {row.Lend ? (
                          <>
                            {" "}
                            <Link href={row.LendHref} className="text-link underline underline-offset-2 hover:text-link-hover">
                              {row.Lend}
                            </Link>
                          </>
                        ) : null}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </details>
      ))}
    </section>
  );
}
