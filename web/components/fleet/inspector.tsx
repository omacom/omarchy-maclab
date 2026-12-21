"use client";

import { X } from "lucide-react";
import { Attendance } from "./attendance";
import Link from "@/components/link";
import { useState } from "react";
import type { Inspected } from "@/app/(lab)/fleet/data";
import { JobActions } from "@/components/jobs/job-actions";
import { Stepper } from "@/components/jobs/job-view";
import { LiveLog } from "@/components/jobs/live-log";
import { State } from "@/components/jobs/parts";
import { type LiveSource, LiveRefresh } from "@/components/live-refresh";
import { isDone, jobState, jobWhat, later } from "@/lib/jobs/job";
import { macColour } from "@/lib/mac-colour";
import { cn } from "@/lib/utils";
import { FenceTake, Fenced, HardReset, Watching, LiveScreen } from "./live-screen";

// The side panel: the job a Mac runs, or its latest, with its stages, its
// live log and the Mac's screen, without leaving Fleet. It follows the job
// as labd answers again, on the stream's events, on its reconnect and every
// minute; an answer older than the one shown is dropped (later), so no log
// line is lost or shown twice.
export function Inspector({ inspected, close, source }: { inspected: Inspected; close: string; source?: LiveSource }) {
  const { name, mac } = inspected;
  const answered = inspected.job?.job ?? null;
  const [job, setJob] = useState(answered);
  const [seen, setSeen] = useState(answered);
  if (answered !== seen) {
    setSeen(answered);
    setJob(job && answered && job.id === answered.id ? later(job, answered) : answered);
  }
  const done = job ? isDone(job) : true;
  const state = job ? jobState(job) : null;
  const page = mac?.page;
  const reset = mac?.acts.reset;

  return (
    <aside aria-label={`${name}: its job and screen`} className="lab-panel grid content-start gap-5 [--panel-bg:var(--panel-inspector)]">
      <LiveRefresh source={source} kinds={["job", "device"]} />
      <div className="flex items-start gap-3">
        <div className="grid gap-1">
          <p className="inline-flex items-center gap-2">
            <span aria-hidden="true" className={cn("h-0.5 w-3", macColour(name).bg)} />
            <Link href={`/macs/${encodeURIComponent(name)}`} className="font-mono text-id hover:text-link-hover">
              {name}
            </Link>
          </p>
          <h2 className="text-section font-medium">{job ? `Job ${job.id} · ${jobWhat(job)}` : "No job yet"}</h2>
          {job && state ? <State tone={state.tone}>{state.words}</State> : null}
        </div>
        <Link href={close} aria-label={`Close ${name}'s panel`} className="ml-auto grid size-8 place-items-center rounded-md hover:bg-accent">
          <X aria-hidden="true" className="size-4" />
        </Link>
      </div>
      {job ? (
        <>
          <span role="status" className="sr-only">
            Job {job.id}: {state?.words}
          </span>
          <Stepper job={job} />
          <LiveLog key={job.id} id={job.id} start={inspected.job?.start} next={inspected.job?.next} events={job.events ?? []} live={!done} />
          <Link href={`/jobs/${job.id}`} className="text-link underline hover:text-link-hover">
            Open job {job.id}&apos;s page
          </Link>
        </>
      ) : (
        <p className="text-muted-foreground">No job of {name}&apos;s is shown to you.</p>
      )}
      <Attendance
        hands={page?.Hands || (inspected.job?.acts.done ? job?.id : undefined)}
        publish={inspected.job?.acts.publish_compare ?? page?.Mac.publish_compare}
        report={inspected.job?.acts.publish ? job?.id : undefined}
        mac={name}
        until={page?.MacOSWait}
      />
      {page?.Fence ? (
        <Fenced name={name} fence={page.Fence} />
      ) : page?.Live ? (
        <Watching until={page.Live.Until}>
          <LiveScreen name={name} live={page.Live} src={mac!.screen} />
        </Watching>
      ) : null}
      <FenceTake name={name} fence={page?.Fence} />
      <div className="grid gap-3 sm:grid-cols-2">
        {job && inspected.job ? <JobActions job={job} acts={inspected.job.acts} done={done} /> : null}
        {reset !== undefined ? <HardReset name={name} sentence={page?.Mac.menu.reset_sentence ?? ""} why={reset} /> : null}
      </div>
    </aside>
  );
}
