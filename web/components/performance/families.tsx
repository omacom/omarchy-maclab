import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { configKey, figure, heatBand } from "@/lib/performance/shape";
import type { PerfExport, PerfExportConfig, PerfFamilyView } from "@/lib/performance/types";
import { cn } from "@/lib/utils";

// The design's heat bands, written out for the build to find.
const heat = ["", "bg-heat-1", "bg-heat-2", "bg-heat-3", "bg-heat-4", "bg-heat-5"];

function Cell({ v }: { v: number | null | undefined }) {
  if (v === null || v === undefined) {
    return <TableCell className="text-center font-mono text-data text-muted-foreground">—</TableCell>;
  }
  return (
    <TableCell className={cn("text-center font-mono text-data text-heat-ink", heat[heatBand(v)])}>{figure(v)}</TableCell>
  );
}

// Every Configuration, chip family by chip family: its Macs, its macOS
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
    <section aria-labelledby="families-title" className="lab-panel grid content-start gap-4 [--panel-bg:var(--panel-results)]">
      <div className="grid gap-1">
        <h2 id="families-title" className="text-panel font-medium">
          Matched macOS results and coverage
        </h2>
        <p className="text-caption text-muted-foreground">
          Each Configuration&apos;s Macs against macOS on the same Macs, as a percent of the macOS version named.
        </p>
      </div>
      {families.map((fam) => (
        <details key={fam.Name} open={fam.Open} className="group grid gap-2">
          <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 py-1 text-ui">
            <span className="font-medium text-ink-primary">{fam.Name}</span>
            <span className="text-caption text-muted-foreground">{fam.Count}</span>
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
              {(fam.Rows ?? []).map((row) => {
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
                        <Cell v={head.overall} />
                        {categories.map((name) => (
                          <Cell key={name} v={head.categories?.find((x) => x.name === name)?.figure} />
                        ))}
                      </>
                    ) : (
                      <TableCell colSpan={categories.length + 2} className="whitespace-normal text-muted-foreground">
                        {row.Waiting || "Not measured on this Release."}
                        {row.Lend ? (
                          <>
                            {" "}
                            <Link href={row.LendHref} className="text-link hover:text-link-hover">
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
