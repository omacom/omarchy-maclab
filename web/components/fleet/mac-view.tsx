import { Attendance } from "./attendance";
import Link from "@/components/link";
import { LiveRefresh } from "@/components/live-refresh";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MacActs, MacPageData, RecordShownLine } from "@/lib/fleet/types";
import { macColour } from "@/lib/mac-colour";
import { cn } from "@/lib/utils";
import { LeaseControls } from "./lease";
import { FenceTake, Fenced, HardReset, Journal, LiveJournal, Watching, LiveScreen } from "./live-screen";
import { MacActions } from "./mac-actions";
import { Marks } from "./marks";
import { FleetState } from "./state";

export const tabs = { overview: "Overview", live: "Live", records: "Records" } as const;
export type Tab = keyof typeof tabs;

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-caption text-ink-secondary">{term}</dt>
      <dd className="min-w-0 text-ink-body">{children}</dd>
    </>
  );
}

function Record({ id, title, lines, empty }: { id: string; title: string; lines: RecordShownLine[] | null; empty: string }) {
  return (
    <section aria-labelledby={id} className="grid gap-2">
      <h2 id={id} className="text-panel font-medium">
        {title}
      </h2>
      {lines?.length ? (
        <ol className="grid gap-1">
          {lines.map((l, i) => (
            <li key={i} className="flex flex-wrap gap-x-3">
              <span className="font-mono text-id text-muted-foreground">{l.when}</span>
              <span className="text-ink-body">{l.line}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

const jobTone: Record<string, string> = {
  "badge-passed": "text-result-passed",
  "badge-failed": "text-result-failed",
  "badge-running": "text-ink-primary",
};

// A Mac's page, as labd shows it to the viewer: its Lease and what they may
// do on Overview, its screen and journal on Live, its records on Records.
export function MacView({ page, acts, tab, screen, journal }: { page: MacPageData; acts: MacActs; tab: Tab; screen: string; journal?: string }) {
  const row = page.Mac;
  const name = row.name;
  const colour = macColour(name);
  const live = page.Live;
  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <LiveRefresh kinds={["device", "job"]} />
      <div className="grid gap-1">
        <nav aria-label="Breadcrumb" className="text-caption text-muted-foreground">
          <Link href="/fleet" className="hover:text-link-hover">
            Fleet
          </Link>{" "}
          /
        </nav>
        <h1 className="flex items-center gap-3 text-page-title">
          <span aria-hidden="true" className={cn("h-0.5 w-4", colour.bg)} />
          <span className="font-mono">{name}</span>
        </h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-secondary">
          <FleetState words={row.state} cls={row.state_class} className="text-ui" />
          <span>
            {row.kind === "Volunteer's" ? `A Volunteer's Mac${row.volunteer ? `, lent by @${row.volunteer}` : ""}` : `${row.kind} Mac`}
          </span>
          <span>{row.configuration}</span>
        </p>
        {page.Facts.Reason ? <p className="text-ink-body">{page.Facts.Reason}</p> : null}
      </div>

      <nav aria-label={`${name}'s page`} className="flex gap-1 border-b">
        {(Object.keys(tabs) as Tab[]).map((t) => (
          <Link
            key={t}
            href={t === "overview" ? `/macs/${encodeURIComponent(name)}` : `/macs/${encodeURIComponent(name)}?tab=${t}`}
            aria-current={t === tab ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-ui",
              t === tab ? "border-brand font-medium text-ink-primary" : "border-transparent text-ink-secondary hover:text-link-hover",
            )}
          >
            {tabs[t]}
          </Link>
        ))}
      </nav>

      <Attendance hands={page.Hands} publish={row.publish_compare} mac={name} until={page.MacOSWait} />
      {tab === "overview" ? (
        <>
          <div className="grid items-start gap-4 md:grid-cols-2">
            <section aria-labelledby="lease-title" className="lab-panel grid content-start gap-3">
              <h2 id="lease-title" className="text-panel font-medium">
                Lease
              </h2>
              {page.Team ? (
                <LeaseControls row={row} endOthers={acts.end_lease} hours={page.Maintainer} />
              ) : (
                <p className="text-ink-body">
                  {row.holder ? `Leased by @${row.holder}${row.until ? ` until ${row.until}` : ""}.` : "Nobody holds its Lease."}
                </p>
              )}
            </section>
            {Object.keys(acts).some((k) => k !== "handle" && k !== "end_lease") ? (
              <section id="actions" aria-labelledby="actions-title" className="lab-panel grid content-start gap-3">
                <h2 id="actions-title" className="text-panel font-medium">
                  Actions
                </h2>
                <MacActions row={row} acts={acts} resetSentence={row.menu.reset_sentence} />
              </section>
            ) : null}
          </div>

          <section aria-labelledby="facts-title" className="grid gap-3">
            <h2 id="facts-title" className="text-panel font-medium">
              Facts
            </h2>
            {page.Team ? (
              <Link href={`/boot?mac=${name}`} className="text-link underline">
                Boot a kernel
              </Link>
            ) : null}
            <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
              <Fact term="Known-good kernel">
                {page.Facts.KnownGood ? <span className="font-mono text-id">{page.Facts.KnownGood}</span> : "none yet: it needs its baseline"}
              </Fact>
              {page.Facts.Kernel ? (
                <Fact term="Kernel now">
                  <span className="font-mono text-id">{page.Facts.Kernel}</span>
                </Fact>
              ) : null}
              {page.Facts.Agent ? (
                <Fact term="lab-agent">
                  <span className="font-mono text-id">{page.Facts.Agent}</span>
                  {page.Facts.LabAgent ? <span className="text-result-partial"> (the lab has {page.Facts.LabAgent})</span> : null}
                </Fact>
              ) : null}
              {page.Facts.UpdateLine || page.MayUpdate ? (
                <Fact term="Update lab-agent">
                  <code className="font-mono text-id break-all">{page.Facts.UpdateLine || `lab agent-update ${name}`}</code>
                </Fact>
              ) : null}
              {page.Facts.LastSeen ? (
                <Fact term="Last seen">
                  <span className="font-mono text-id">{page.Facts.LastSeen}</span>
                </Fact>
              ) : null}
              {page.Facts.Cable ? <Fact term="Cable">{page.Facts.Cable}</Fact> : null}
              {page.Facts.NoHardReset ? <Fact term="Hard reset">{page.Facts.NoHardReset}</Fact> : null}
              {page.Facts.Queued ? <Fact term="Queued">{page.Facts.Queued === 1 ? "1 job" : `${page.Facts.Queued} jobs`}</Fact> : null}
              {page.Facts.Volunteers ? (
                <>
                  <Fact term="Access level">{page.Facts.AccessLevel}</Fact>
                  {page.Facts.Window ? <Fact term="Availability window">{page.Facts.Window}</Fact> : null}
                  {page.Facts.Counted ? <Fact term="Counted">{page.Facts.Counted}</Fact> : null}
                </>
              ) : null}
              {row.handle ? <Fact term="Mac handle">{row.handle.words}</Fact> : null}
            </dl>
          </section>

          <Marks page={page} handle={acts.handle} />

          <section aria-labelledby="jobs-title" className="grid gap-3">
            <h2 id="jobs-title" className="text-panel font-medium">
              Jobs
            </h2>
            {page.Jobs?.length ? (
              <Table className="text-ui">
                <TableHeader>
                  <TableRow className="border-rule-grid hover:bg-transparent">
                    <TableHead scope="col" className="text-ink-secondary">
                      Job
                    </TableHead>
                    <TableHead scope="col" className="text-ink-secondary">
                      What
                    </TableHead>
                    <TableHead scope="col" className="text-ink-secondary">
                      Asked by
                    </TableHead>
                    <TableHead scope="col" className="text-ink-secondary">
                      State
                    </TableHead>
                    <TableHead scope="col" className="text-ink-secondary">
                      When
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.Jobs.map((j) => (
                    <TableRow key={j.id} className="border-rule-grid hover:bg-transparent">
                      <TableCell>
                        <Link href={`/jobs/${j.id}`} className="font-mono text-id text-link underline hover:text-link-hover">
                          {j.id}
                        </Link>
                      </TableCell>
                      <TableCell>{j.what}</TableCell>
                      <TableCell>{j.by ? `@${j.by}` : <span className="text-muted-foreground">the lab</span>}</TableCell>
                      <TableCell className={jobTone[j.state_class] ?? "text-muted-foreground"}>{j.state}</TableCell>
                      <TableCell className="font-mono text-id text-muted-foreground">{j.when}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="text-muted-foreground">No job has run on {name} yet.</p>
            )}
          </section>
        </>
      ) : null}

      {tab === "live" ? (
        <div className="grid gap-3">
          {page.Fence ? (
            <Fenced name={name} fence={page.Fence} />
          ) : live ? (
            <div className="grid gap-6 md:grid-cols-2">
              <Watching until={live.Until}>
                <LiveScreen name={name} live={live} src={screen} level={2} />
              </Watching>
              <div className="grid content-start gap-6">
                <nav aria-label="Live logs" className="flex gap-3 text-link">
                  {["Journal", "Kernel", "Events"].map((label) => (
                    <Link
                      key={label}
                      href={`/macs/${name}?tab=live&logs=${label.toLowerCase()}`}
                      aria-current={live.Logs === label.toLowerCase() ? "page" : undefined}
                    >
                      {label}
                    </Link>
                  ))}
                </nav>
                {live.Logs === "events" ? (
                  <Watching until={live.Until}>
                    <Record title="Events" id="events" lines={live.Events} empty="No warnings or errors in the last day." />
                  </Watching>
                ) : journal !== undefined ? (
                  <Journal name={name} text={journal} level={2} />
                ) : live.NotNow ? (
                  <p className="text-ink-secondary">{live.NotNow}</p>
                ) : live.API ? (
                  <Watching until={live.Until}>
                    <LiveJournal key={name + live.Logs} name={name} live={live} />
                  </Watching>
                ) : null}
                {live.Reset ? <HardReset name={name} sentence={live.Reset.Sentence} why={live.Reset.Why} /> : null}
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground">{name}&apos;s screen and journal are not shown to you.</p>
          )}
          <FenceTake name={name} fence={page.Fence} />
        </div>
      ) : null}

      {tab === "records" ? (
        <div className="grid gap-6">
          <Record id="leases-title" title="Lease record" lines={page.Leases} empty="No Lease yet." />
          <Record id="record-title" title={`${name}'s record`} lines={page.MacRecord} empty="Nothing recorded yet." />
          {page.ShowAudit ? <Record id="audit-title" title="Audit log" lines={page.Audit} empty="Nothing in the Audit log yet." /> : null}
          {page.Exec ? <Record id="exec-title" title="Exec record" lines={page.Exec} empty="No command has run yet." /> : null}
        </div>
      ) : null}
    </main>
  );
}
