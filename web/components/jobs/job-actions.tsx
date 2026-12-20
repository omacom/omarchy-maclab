"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { cancelJob, retryJob } from "@/app/(lab)/jobs/[id]/actions";
import { Button } from "@/components/ui/button";
import type { Job, JobActs } from "@/lib/jobs/types";

type Said = { words: string; again?: string; undone?: boolean; refused?: boolean };

// Cancel and Retry, as labd offers them to the viewer (acts). Cancel stops a
// job and is asked twice; Retry queues it again and offers Undo, which
// cancels the job it queued.
export function JobActions({ job, acts, done }: { job: Job; acts: JobActs; done: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, start] = useTransition();
  const sure = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (asking) sure.current?.focus();
  }, [asking]);

  const canCancel = acts.cancel && !done;
  const canRetry = acts.retry && done;
  if (!canCancel && !canRetry && !said) return null;

  function stopAsking() {
    setAsking(false);
    first.current?.focus();
  }

  function cancel() {
    start(async () => {
      const r = await cancelJob(job.id);
      setAsking(false);
      setSaid(r.done ? { words: `Job ${job.id} is canceled.` } : { words: r.sentence, refused: true });
      router.refresh();
    });
  }

  function retry() {
    start(async () => {
      const r = await retryJob(job.id);
      setSaid(r.done ? { words: `Job ${r.id} is queued.`, again: r.id } : { words: r.sentence, refused: true });
      router.refresh();
    });
  }

  function undo(again: string) {
    start(async () => {
      const r = await cancelJob(again);
      setSaid(r.done ? { words: `Job ${again} is canceled.`, undone: true } : { words: r.sentence, refused: true });
      router.refresh();
    });
  }

  const warning = `Cancel job ${job.id} on ${job.spec.device}? It stops, and a Mac it booted returns to its Known-good kernel.`;
  return (
    <div className="grid gap-3">
      {canCancel && !asking ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button ref={first} variant="outline" onClick={() => setAsking(true)} disabled={busy}>
            Cancel
          </Button>
        </div>
      ) : null}
      {canCancel && asking ? (
        <div
          role="group"
          aria-labelledby="cancel-warning"
          className="grid gap-3 rounded-md border border-rule-essential p-3"
          onKeyDown={(e) => e.key === "Escape" && stopAsking()}
        >
          <p id="cancel-warning" className="text-ink-body">
            {warning}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button ref={sure} variant="destructive" onClick={cancel} disabled={busy}>
              Cancel job {job.id}
            </Button>
            <Button variant="ghost" onClick={stopAsking} disabled={busy}>
              Keep it running
            </Button>
          </div>
        </div>
      ) : null}
      {canRetry ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={retry} disabled={busy}>
            Retry
          </Button>
          <span className="text-caption text-muted-foreground">
            {job.spec.compare
              ? "Queues the same Compare again: the same Mac, sets, tier, macOS and person at the Mac, as you, under your Lease."
              : "Queues the same Mac, kernel, tests and arguments again, as you."}
          </span>
        </div>
      ) : null}
      <div role="status" aria-live="polite" className="empty:hidden">
        {said ? (
          <p
            className={`flex flex-wrap items-center gap-3 rounded-md bg-panel-toast px-3 py-2 shadow-popover ${said.refused ? "text-result-failed" : "text-ink-body"}`}
          >
            <span>{said.words}</span>
            {said.again && !said.undone ? (
              <>
                <Link href={`/jobs/${said.again}`} className="text-link hover:text-link-hover">
                  Open job {said.again}
                </Link>
                <Button variant="ghost" onClick={() => undo(said.again!)} disabled={busy}>
                  Undo
                </Button>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}
