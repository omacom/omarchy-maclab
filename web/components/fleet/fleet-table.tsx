import { MacPicture } from "./picture";
import Link from "@/components/link";
import type { FleetMac } from "@/app/(lab)/fleet/data";
import { ChipRow } from "@/components/chip-head";
import { KeyRows } from "@/components/key-rows";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { byChip } from "@/lib/chips";
import { query, type SortKey, sortKeys, type View } from "@/lib/fleet/list";
import { macColour } from "@/lib/mac-colour";
import { cn } from "@/lib/utils";
import { Elapsed } from "./elapsed";
import { Holder } from "./lease";
import { RowMenu } from "./row-menu";
import { FleetState } from "./state";

// A column's head: a link that sorts by it, the other way when it already
// does, with aria-sort saying how the rows are sorted.
function Sorted({ k, view, className }: { k: SortKey; view: View; className?: string }) {
  const on = view.sort === k;
  const href = `/fleet${query({ ...view, sort: k, desc: on && !view.desc })}`;
  return (
    <TableHead scope="col" aria-sort={on ? (view.desc ? "descending" : "ascending") : undefined} className={cn("text-ink-secondary", className)}>
      <Link href={href} className="inline-flex items-center gap-1 hover:text-link-hover">
        {sortKeys[k]}
        {on ? <span aria-hidden="true">{view.desc ? "↓" : "↑"}</span> : null}
      </Link>
    </TableHead>
  );
}

export const fleetChip = (m: FleetMac) => m.chip || m.row.chip;

// Fleet's table: the Macs under their chip, a row for each, its name a link that opens its job in
// the side panel, its state in the design's words and colour, who holds its
// Lease until when, what it runs and for how long, and its ⋯ menu.
export function FleetTable({ macs, view, at }: { macs: FleetMac[]; view: View; at: string }) {
  return (
    <KeyRows className="overflow-x-auto">
      <Table className="text-ui">
        <caption className="sr-only">Every Mac the lab shows you, and its state</caption>
        <TableHeader>
          <TableRow className="h-10 border-rule-grid hover:bg-transparent">
            <Sorted k="name" view={view} />
            <Sorted k="state" view={view} />
            <Sorted k="chip" view={view} />
            <Sorted k="kernel" view={view} />
            <Sorted k="holder" view={view} />
            <TableHead scope="col" className="text-ink-secondary">
              Running
            </TableHead>
            <TableHead scope="col">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        {byChip(macs, fleetChip).map(([chip, group]) => (
          <TableBody key={chip}>
            <ChipRow chip={chip} columns={7} level={2} />
            {group.map((m) => {
              const { row, kernel, job, card } = m;
              const selected = view.mac === row.name;
              return (
                <TableRow
                  key={row.name}
                  id={`mac-${row.name}`}
                  className={cn("h-(--table-row) border-rule-grid hover:bg-transparent", selected && "*:bg-surface-selected")}
                >
                  <TableCell className="relative">
                    {selected ? <span aria-hidden="true" className="absolute top-1/2 left-0 h-7 w-0.5 -translate-y-1/2 bg-ink-primary" /> : null}
                    <Link
                      href={`/fleet${query({ ...view, mac: selected ? "" : row.name })}`}
                      aria-current={selected ? "true" : undefined}
                      aria-label={selected ? `${row.name}, its job is open` : `${row.name}: open its job`}
                      className="inline-flex items-center gap-2 hover:text-link-hover"
                    >
                      <span aria-hidden="true" className={cn("h-0.5 w-3 shrink-0", macColour(row.name).bg)} />
                      {row.picture ? <MacPicture picture={row.picture} /> : null}
                      <span className="font-mono text-id">{row.name}</span>
                    </Link>
                    {row.handle?.words ? <span className="block text-caption text-muted-foreground">{row.handle.words}</span> : null}
                    {row.old_agent ? (
                      <span className="block whitespace-normal text-caption text-result-partial">
                        lab-agent {row.old_agent} · lab has {row.lab_agent}
                      </span>
                    ) : null}
                    {row.cable ? (
                      <span title={row.no_hard_reset} className="block text-caption text-muted-foreground">
                        Cable · {row.cable}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <FleetState words={row.state} cls={row.state_class} />
                  </TableCell>
                  <TableCell className="text-ink-body">{fleetChip(m) || <span className="text-muted-foreground">{row.configuration || "—"}</span>}</TableCell>
                  <TableCell className="font-mono text-id">{kernel || <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell>
                    <Holder row={row} />
                  </TableCell>
                  <TableCell>
                    {job ? (
                      <span className="grid">
                        <span className="font-mono text-id">job {job.id}</span>
                        {job.since ? <Elapsed since={job.since} at={at} /> : null}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="w-10">
                    <RowMenu row={row} card={card} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        ))}
      </Table>
    </KeyRows>
  );
}
