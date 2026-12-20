import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { figure, value } from "@/lib/performance/shape";
import type { PerfExportComparison } from "@/lib/performance/types";

// A Configuration's benchmarks on one Release, category by category: what
// Omarchy measured, what macOS did on the same Macs, the percent of macOS,
// or why a row has no figure; and the Volunteer Macs' percent where they
// show.
export function MatchedTable({
  headline,
  volunteers,
  release,
}: {
  headline: PerfExportComparison;
  volunteers?: PerfExportComparison;
  release: string;
}) {
  const categories = headline.categories ?? [];
  const metrics = headline.metrics ?? [];
  return (
    <section aria-labelledby="matched-title" className="lab-panel grid content-start gap-4 [--panel-bg:var(--panel-results)]">
      <div className="grid gap-1">
        <h2 id="matched-title" className="text-panel font-medium">
          Matched macOS results on <span className="font-mono">{release}</span>
        </h2>
        <p className="text-caption text-muted-foreground">
          macOS {headline.macos_version} ({headline.macos_build}), {headline.macs_paired}{" "}
          {headline.macs_paired === 1 ? "Mac" : "Macs"} paired; {headline.coverage.measured} of {headline.coverage.rows}{" "}
          benchmarks measured.
        </p>
      </div>
      {categories.map((cat) => {
        const rows = metrics.filter((m) => m.category === cat.name);
        return (
          <details key={cat.name} open={["CPU", "GPU", "AI"].includes(cat.name)} className="grid gap-2">
            <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 py-1">
              <span className="font-medium text-ink-primary">{cat.name}</span>
              <span className="font-mono text-data text-ink-body">{figure(cat.figure)}</span>
              <span className="text-caption text-muted-foreground">
                {cat.coverage.measured} of {cat.coverage.rows} measured
              </span>
            </summary>
            <Table className="text-ui">
              <TableHeader>
                <TableRow className="border-rule-grid hover:bg-transparent">
                  <TableHead scope="col" className="text-ink-secondary">
                    Benchmark
                  </TableHead>
                  <TableHead scope="col" className="text-right text-ink-secondary">
                    Omarchy
                  </TableHead>
                  <TableHead scope="col" className="text-right text-ink-secondary">
                    macOS
                  </TableHead>
                  <TableHead scope="col" className="text-right text-ink-secondary">
                    Of macOS
                  </TableHead>
                  {volunteers ? (
                    <TableHead scope="col" className="text-right text-ink-secondary">
                      Volunteer Macs
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((m) => {
                  const v = volunteers?.metrics?.find((x) => x.metric === m.metric && x.capacity === m.capacity);
                  return (
                    <TableRow key={`${m.metric}@${m.capacity ?? ""}`} className="border-rule-grid hover:bg-transparent">
                      <TableHead scope="row" className="font-normal">
                        <span className="font-mono text-id text-ink-body">{m.metric}</span>
                        {m.capacity ? <span className="text-caption text-muted-foreground"> · SSD {m.capacity} GB</span> : null}
                        <span className="block text-caption text-muted-foreground">
                          {m.unit} · {m.higher_is_better ? "higher is better" : "lower is better"}
                        </span>
                      </TableHead>
                      <TableCell className="text-right font-mono text-data">
                        {m.omarchy === null && m.reason ? (
                          <span className="text-result-failed">{m.reason.replaceAll("_", " ")}</span>
                        ) : (
                          value(m.omarchy)
                        )}
                      </TableCell>
                      <TableCell className="text-right font-mono text-data text-ink-secondary">{value(m.macos)}</TableCell>
                      <TableCell className="text-right font-mono text-data">{figure(m.ratio)}</TableCell>
                      {volunteers ? (
                        <TableCell className="text-right font-mono text-data">{figure(v?.ratio)}</TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </details>
        );
      })}
    </section>
  );
}
