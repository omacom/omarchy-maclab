"use client";

import { Check, X } from "lucide-react";
import Link from "@/components/link";
import { useState } from "react";
import { LiveRefresh } from "@/components/live-refresh";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  doneAt,
  isDone,
  jobFiles,
  jobState,
  jobWhat,
  later,
  newErrorsShown,
  says,
  stepOf,
  steps,
  testsAsked,
  testVerdict,
} from "@/lib/jobs/job";
import type { Job, JobActs, OMTCheck } from "@/lib/jobs/types";
import type { LiveSource } from "@/components/live-refresh";
import { cn } from "@/lib/utils";
import { took, whenDay } from "@/lib/when";
import { Attendance } from "@/components/fleet/attendance";
import { JobActions } from "./job-actions";
import { LiveLog } from "./live-log";
import { By, Mac, State, toneText } from "./parts";
import { withBase } from "@/lib/base-path";

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-caption text-ink-secondary">{term}</dt>
      <dd className="min-w-0 text-ink-body">{children}</dd>
    </>
  );
}

export function Stepper({ job }: { job: Job }) {
  const { at, failed } = stepOf(job);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-caption" aria-label="Steps">
      {steps.map((name, i) => {
        const state = i < at ? "done" : i === at && failed ? "failed" : i === at ? "current" : "pending";
        return (
          <li key={name} className="flex items-center gap-2" aria-current={state === "current" ? "step" : undefined}>
            {i > 0 ? (
              <span aria-hidden="true" className="text-muted-foreground">
                →
              </span>
            ) : null}
            <span
              aria-hidden="true"
              className={cn(
                "grid size-(--step-size) place-items-center rounded-full border",
                state === "done" && "border-result-passed text-result-passed",
                state === "current" && "border-brand ring-1 ring-brand",
                state === "failed" && "border-result-failed text-result-failed",
                state === "pending" && "border-rule-control",
              )}
            >
              {state === "done" ? <Check className="size-3" /> : state === "failed" ? <X className="size-3" /> : null}
            </span>
            <span className={state === "pending" ? "text-muted-foreground" : "text-ink-body"}>
              {name}
              {state === "done" ? <span className="sr-only">, done</span> : null}
              {state === "failed" ? <span className="text-result-failed">, failed</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const checkGroups: [keyof Pick<NonNullable<Job["result"]["omt"]>, "regressions" | "fixed" | "allowed" | "lab_boot">, string, string][] = [
  ["regressions", "regressed", "text-result-failed"],
  ["fixed", "fixed", "text-result-passed"],
  ["allowed", "allowed", "text-muted-foreground"],
  ["lab_boot", "lab boot", "text-muted-foreground"],
];

const reportTone: Record<string, string> = {
  published: "text-result-passed",
  hidden: "text-result-partial",
  deleted: "text-result-failed",
  "not published": "text-muted-foreground",
};

// A job's page: its state, what it found, its log and files, and what the
// viewer may do to it. It follows the job live (useLive): each answer
// replaces the last unless it is older (later).
export function JobView({
  job: answered,
  acts,
  source,
  start,
  next,
}: {
  job: Job;
  acts: JobActs;
  start?: number;
  next?: number;
  source?: LiveSource;
}) {
  const [job, setJob] = useState(answered);
  const [seen, setSeen] = useState(answered);
  if (answered !== seen) {
    setSeen(answered);
    setJob(later(job, answered));
  }

  const done = isDone(job);
  const state = jobState(job);
  const spec = job.spec;
  const res = job.result;
  const files = jobFiles(job);
  const tests = testsAsked(job);
  const kernelEvents = (res.kernel_events ?? []).filter((e) => e.kind !== "warning");
  const newErrors = res.new_error_lines ?? [];
  const omt = res.omt;

  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      {done ? null : <LiveRefresh source={source} kinds={["job"]} />}
      <div className="grid gap-1">
        <nav aria-label="Breadcrumb" className="text-caption text-muted-foreground">
          <Link href="/jobs" className="hover:text-link-hover">
            Jobs
          </Link>{" "}
          /
        </nav>
        <h1 className="text-page-title">
          Job <span className="font-mono">{job.id}</span>
        </h1>
        <p className="text-ink-secondary">
          {jobWhat(job)} on <Mac name={spec.device} />, asked by <By handle={job.maintainer} />.
        </p>
      </div>

      <Card className="grid gap-5 [--panel-bg:var(--panel-inspector)]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <State tone={state.tone} className="text-ui">
            {state.words}
          </State>
          <span className="text-ink-body">{says(job)}</span>
          <span role="status" className="sr-only">
            Job {job.id}: {state.words}
          </span>
        </div>
        <Stepper job={job} />
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2">
          <Fact term="Mac">
            <Mac name={spec.device} />
          </Fact>
          <Fact term="Asked">
            <span className="font-mono text-id">{whenDay(job.created)}</span>, by <By handle={job.maintainer} />
          </Fact>
          {job.under_lease || job.without_lease ? (
            <Fact term="Lease">{job.under_lease ? "Ran under a Lease" : "Ran without a Lease"}</Fact>
          ) : null}
          {done ? <Fact term="Took">{took(Date.parse(doneAt(job)) - Date.parse(job.created))}</Fact> : null}
          {res.booted && res.boot_seconds ? <Fact term="Booted in">{took(res.boot_seconds * 1000)}</Fact> : null}
          {spec.compare ? (
            <>
              <Fact term="Before (A)">
                <span className="font-mono text-id">{spec.compare.before}</span>
                {spec.compare.before === "current" ? ": the Mac's known-good system" : null}
              </Fact>
              <Fact term="After (B)">
                <span className="font-mono text-id">{spec.compare.after}</span>
              </Fact>
              <Fact term="Tier">{spec.compare.tier}</Fact>
              <Fact term="macOS">{spec.compare.macos ? "yes" : "no"}</Fact>
              <Fact term="A person at the Mac">{spec.compare.hands ? "yes" : "no"}</Fact>
            </>
          ) : (
            <Fact term="Kernel">
              {spec.source ? (
                <>
                  built from <span className="font-mono text-id break-all">{spec.source}</span>
                  {spec.build ? (
                    <>
                      , build <span className="font-mono text-id">{spec.build}</span>
                    </>
                  ) : null}
                  {spec.kernel ? <span className="block font-mono text-id">{spec.kernel}</span> : null}
                </>
              ) : spec.kernel ? (
                <span className="font-mono text-id">{spec.kernel}</span>
              ) : (
                "the Mac's Known-good kernel"
              )}
            </Fact>
          )}
          {spec.cmdline ? (
            <Fact term="Arguments">
              <span className="font-mono text-id break-all">{spec.cmdline}</span>
            </Fact>
          ) : null}
          {tests ? <Fact term="Tests">{tests}</Fact> : null}
          {spec.boot_timeout_sec ? <Fact term="Boot timeout">{spec.boot_timeout_sec} s</Fact> : null}
          {job.retry_of ? (
            <Fact term="Retries">
              <Link href={`/jobs/${job.retry_of}`} className="font-mono text-id text-link underline hover:text-link-hover">
                {job.retry_of}
              </Link>
            </Fact>
          ) : null}
          {res.fell_back ? <Fact term="Fell back">the Mac came back on its Known-good kernel</Fact> : null}
        </dl>
        <Attendance hands={acts.done ? job.id : undefined} publish={acts.publish_compare} report={acts.publish ? job.id : undefined} />
        <JobActions job={job} acts={acts} done={done} />
      </Card>

      <LiveLog key={job.id} id={job.id} start={start} next={next} events={job.events ?? []} live={!done} />

      {res.tests && res.tests.length > 0 ? (
        <section aria-labelledby="tests-title" className="grid gap-3">
          <h2 id="tests-title" className="text-panel font-medium">
            Tests
          </h2>
          <Table className="text-ui">
            <TableHeader>
              <TableRow className="border-rule-grid hover:bg-transparent">
                <TableHead className="text-ink-secondary">Test</TableHead>
                <TableHead className="text-ink-secondary">Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {res.tests.map((t) => {
                const v = testVerdict(t);
                return (
                  <TableRow key={t.name} className="border-rule-grid align-top hover:bg-transparent">
                    <TableCell className="font-mono text-id">{t.name}</TableCell>
                    <TableCell className="whitespace-normal">
                      <span className={toneText(v.tone)}>{v.words}</span>
                      {t.tail ? (
                        <pre className="mt-2 overflow-x-auto rounded-md bg-panel-log p-2 font-mono text-data text-ink-body">{t.tail}</pre>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </section>
      ) : null}

      {res.compare ? (
        <section aria-labelledby="compare-title" className="grid gap-2">
          <h2 id="compare-title" className="text-panel font-medium">
            Compare
          </h2>
          <p className="text-ink-body">
            {res.compare.regressed} regressed, {res.compare.fixed} fixed, from <span className="font-mono text-id">{res.compare.before}</span> to{" "}
            <span className="font-mono text-id">{res.compare.after}</span>.{" "}
            <Link href={`/results/compares/${encodeURIComponent(job.id)}`} className="text-link underline hover:text-link-hover">
              The Compare&apos;s report
            </Link>
          </p>
        </section>
      ) : null}

      {omt ? (
        <section aria-labelledby="omt-title" className="grid gap-2">
          <h2 id="omt-title" className="text-panel font-medium">
            omarchy-m-test
          </h2>
          <p className="text-ink-body">
            <span className="font-mono text-id">{omt.tool}</span>: {omt.pass} pass, {omt.fail} fail, {omt.skip} skipped.{" "}
            <span className="text-muted-foreground">Compared with {omt.compared_to || "nothing"}.</span>
          </p>
          {checkGroups.some(([k]) => (omt[k] as OMTCheck[] | undefined)?.length) ? (
            <ul className="grid gap-1">
              {checkGroups.flatMap(([k, tag, tone]) =>
                ((omt[k] as OMTCheck[] | undefined) ?? []).map((c) => (
                  <li key={`${k}-${c.id}`}>
                    <span className={tone}>{tag}</span> <span className="font-mono text-id">{c.id}</span>
                    {c.evidence ? <span className="text-ink-secondary"> · {c.evidence}</span> : null}
                  </li>
                )),
              )}
            </ul>
          ) : null}
          {omt.report_state ? (
            <p className="text-ink-body">
              Report: <span className={reportTone[omt.report_state] ?? "text-ink-body"}>{omt.report_state}</span>
              {(omt.report_state === "published" || omt.report_state === "hidden") && omt.report_id ? (
                <>
                  {" "}
                  <Link href={`/results/reports/${encodeURIComponent(omt.report_id)}`} className="text-link underline hover:text-link-hover">
                    the report
                  </Link>
                </>
              ) : null}
              {omt.report_state === "deleted" && omt.report_deleted ? (
                <span className="text-muted-foreground">
                  {" "}
                  by {omt.report_deleted.by}, {whenDay(omt.report_deleted.time)}
                </span>
              ) : null}
              {omt.report_state === "not published" && omt.publish_note ? (
                <span className="text-muted-foreground"> {omt.publish_note}</span>
              ) : null}
            </p>
          ) : null}
        </section>
      ) : null}

      {(res.recovery?.length ?? 0) > 0 || kernelEvents.length > 0 || newErrors.length > 0 ? (
        <section aria-labelledby="kernel-title" className="grid gap-3">
          <h2 id="kernel-title" className="text-panel font-medium">
            What the kernel did
          </h2>
          {res.recovery?.length ? (
            <div className="grid gap-1">
              <p className="text-caption text-ink-secondary">Recovery the lab needed</p>
              <ul className="grid gap-1">
                {res.recovery.map((r) => (
                  <li key={r} className="text-result-partial">
                    {r}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {kernelEvents.length ? (
            <div className="grid gap-1">
              <p className="text-caption text-ink-secondary">Kernel events</p>
              <ul className="grid gap-1 font-mono text-data">
                {kernelEvents.map((e, i) => (
                  <li key={i}>
                    <span className="text-result-failed">{e.kind}</span> <span className="text-muted-foreground">{e.source}</span>{" "}
                    <span className="text-ink-body break-all">{e.line}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {newErrors.length ? (
            <div className="grid gap-1">
              <p className="text-caption text-ink-secondary">Kernel lines the baseline does not have</p>
              <ul className="grid gap-1 font-mono text-data text-ink-body">
                {newErrors.slice(0, newErrorsShown).map((l, i) => (
                  <li key={i} className="break-all">
                    {l}
                  </li>
                ))}
              </ul>
              {newErrors.length > newErrorsShown ? (
                <p className="text-muted-foreground">And {newErrors.length - newErrorsShown} more, in the files.</p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {files.length > 0 ? (
        <section aria-labelledby="files-title" className="grid gap-2">
          <h2 id="files-title" className="text-panel font-medium">
            Files ({files.length})
          </h2>
          <ul className="grid gap-1">
            {files.map((f) => (
              <li key={f}>
                <a
                  href={withBase(`/relay/api/jobs/${encodeURIComponent(job.id)}/files/${f.split("/").map(encodeURIComponent).join("/")}`)}
                  className="font-mono text-id text-link underline hover:text-link-hover"
                >
                  {f}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
