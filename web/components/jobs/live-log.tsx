"use client";

import { Copy, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { type LineTone, lineTone } from "@/lib/jobs/job";
import type { JobEvent } from "@/lib/jobs/types";
import { clock } from "@/lib/when";

const tones: Record<LineTone, string> = {
  event: "text-syntax-event",
  loading: "text-chart-6",
  ok: "text-result-passed",
  bad: "text-result-failed",
  output: "text-syntax-output",
};

// The job's log as it grows. Pause holds what is shown while the job goes
// on; reading earlier lines keeps the place; Resume shows the rest. The
// lines are not read out one by one: the job's stage is, apart (see
// JobView).
export function LiveLog({ events, live }: { events: JobEvent[]; live: boolean }) {
  const [held, setHeld] = useState<JobEvent[] | null>(null);
  const [copied, setCopied] = useState(false);
  const well = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  const shown = held ?? events;

  useEffect(() => {
    const el = well.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  function onScroll() {
    const el = well.current;
    if (el) following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  }

  async function copy() {
    await navigator.clipboard.writeText(shown.map((e) => `${clock(e.time)} ${e.msg}`).join("\n"));
    setCopied(true);
  }

  const waiting = events.length - shown.length;
  return (
    <section aria-labelledby="log-title" className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="log-title" className="text-panel font-medium">
          {live ? "Live log" : "Log"}
        </h2>
        {held ? (
          <span className="text-caption text-muted-foreground">
            Paused{waiting > 0 ? `, ${waiting} new ${waiting === 1 ? "line" : "lines"}` : ""}
          </span>
        ) : null}
        <span className="ml-auto flex gap-2">
          {live ? (
            held ? (
              <Button variant="outline" onClick={() => setHeld(null)}>
                <Play aria-hidden="true" />
                Resume
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setHeld(events)}>
                <Pause aria-hidden="true" />
                Pause
              </Button>
            )
          ) : null}
          <Button variant="outline" onClick={copy} disabled={shown.length === 0}>
            <Copy aria-hidden="true" />
            Copy
          </Button>
          <span role="status" className="sr-only">
            {copied ? "The log is copied." : ""}
          </span>
        </span>
      </div>
      {shown.length > 0 ? (
        <ol
          ref={well}
          onScroll={onScroll}
          tabIndex={0}
          aria-label="Log lines"
          className="max-h-96 overflow-y-auto rounded-md border bg-panel-log p-3 font-mono text-data"
        >
          {shown.map((e, i) => (
            <li key={i} className="flex gap-3">
              <time dateTime={e.time} className="shrink-0 text-syntax-time">
                {clock(e.time)}
              </time>
              <span className={tones[lineTone(e.msg)]}>{e.msg}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground">Nothing yet.</p>
      )}
    </section>
  );
}
