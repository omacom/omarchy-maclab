import Link from "@/components/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type ChangeRow, figure, signed } from "@/lib/performance/shape";
import { Bar, Change } from "./parts";

// Each Configuration's Overall on the Release shown, as bars from a common
// zero against a shared maximum, with its change in points from the Release
// before. The table is the chart: every figure is printed.
// query is the reader's set, Release and Volunteers choice, which a
// Configuration's link keeps, as labd's links do.
export function ChangeTable({ release, before, rows, query }: { release: string; before: string | null; rows: ChangeRow[]; query: string }) {
  const max = Math.max(100, ...rows.map((r) => r.value ?? 0));
  return (
    <section aria-labelledby="change-title" className="lab-panel grid min-w-0 content-start gap-4 [--panel-bg:var(--panel-comparison)]">
      <div className="grid gap-1">
        <h2 id="change-title" className="text-panel font-medium">
          Overall on <span className="font-mono">{release}</span>
        </h2>
        <p className="text-caption text-muted-foreground">
          {before ? (
            <>
              Percent of macOS, and its change in points from <span className="font-mono">{before}</span>. Higher is better.
            </>
          ) : (
            "Percent of macOS. No previous qualified Release to compare with."
          )}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">No Configuration is measured on this Release.</p>
      ) : (
        <Table className="text-ui">
          <TableHeader>
            <TableRow className="border-rule-grid hover:bg-transparent">
              <TableHead scope="col" className="text-ink-secondary">
                Configuration
              </TableHead>
              <TableHead scope="col" className="w-1/3 text-ink-secondary">
                <span className="sr-only">Bar</span>
              </TableHead>
              <TableHead scope="col" className="text-right text-ink-secondary">
                Overall
              </TableHead>
              <TableHead scope="col" className="text-right text-ink-secondary">
                Change
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key} className="border-rule-grid hover:bg-transparent">
                <TableHead scope="row" className="font-normal">
                  <Link href={`/performance/${r.key}${query}`} title={r.name} className="text-ink-body hover:text-link-hover">
                    {r.label}
                  </Link>
                </TableHead>
                <TableCell>
                  <Bar value={r.value} max={max} />
                </TableCell>
                <TableCell className="text-right font-mono text-data">{figure(r.value)}</TableCell>
                <TableCell className="w-24 text-right whitespace-normal">
                  {r.unlike ? (
                    <span className="inline-block text-caption whitespace-normal text-muted-foreground">not like with like</span>
                  ) : (
                    <Change text={r.from ? signed(r.points, "pts") : "Base"} way={r.way} />
                  )}
                  {r.from && r.from !== before && <span className="block text-caption">from {r.from}</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
