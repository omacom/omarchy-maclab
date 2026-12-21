import Link from "@/components/link";
import { KeyRows } from "@/components/key-rows";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { jobState, jobWhat } from "@/lib/jobs/job";
import type { JobSummary as Job } from "@/lib/jobs/types";
import { whenDay } from "@/lib/when";
import { By, Mac, State } from "./parts";

// Jobs as a table, newest first unless the address sorts it otherwise.
export function JobsTable({ jobs }: { jobs: Job[] }) {
  return (
    <KeyRows className="min-w-0">
      <Table className="text-ui">
        <TableHeader>
          <TableRow className="h-(--table-head) border-rule-grid hover:bg-transparent">
            <TableHead className="text-ink-secondary">Job</TableHead>
            <TableHead className="text-ink-secondary">Mac</TableHead>
            <TableHead className="text-ink-secondary">What</TableHead>
            <TableHead className="text-ink-secondary">Asked by</TableHead>
            <TableHead className="text-ink-secondary">State</TableHead>
            <TableHead className="text-ink-secondary">Asked</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {jobs.map((j) => {
            const state = jobState(j);
            return (
              <TableRow key={j.id} className="h-(--table-row) border-rule-grid hover:bg-accent">
                <TableCell>
                  <Link href={`/jobs/${encodeURIComponent(j.id)}`} className="font-mono text-id text-link hover:text-link-hover">
                    {j.id}
                  </Link>
                </TableCell>
                <TableCell>
                  <Mac name={j.spec.device} />
                </TableCell>
                <TableCell className="text-ink-body">{jobWhat(j)}</TableCell>
                <TableCell>
                  <By handle={j.maintainer} />
                </TableCell>
                <TableCell>
                  <State tone={state.tone}>{state.words}</State>
                </TableCell>
                <TableCell className="font-mono text-id whitespace-nowrap text-muted-foreground">{whenDay(j.created)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </KeyRows>
  );
}
