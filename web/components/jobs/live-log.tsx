"use client";

import { Copy, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { withBase } from "@/lib/base-path";
import type { Schemas } from "@/lib/labd/contract";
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
// on, and until Resume even once it ends; reading earlier lines keeps the
// place; Resume shows the rest. The lines are not read out one by one: the
// job's stage is, apart (see JobView).
type LogProps = { events: JobEvent[]; live: boolean; id?: string; start?: number; next?: number };

export function LiveLog({ events: initial, live, id, start: first = 0, next }: LogProps) {
  const [tail, setTail] = useState({ events: initial, next, start: first, dropped: false });
  const cursor = useRef(next);
  // The page refresh signals a new high-water mark. Only append answers
  // beginning at our last acknowledged offset, even after a long outage.
  useEffect(() => {
    if (!id || next === undefined || cursor.current === undefined || next <= cursor.current) return;
    const job = id;
    const target = next;
    const controller = new AbortController();
    const { signal } = controller;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function resume() {
      try {
        while (!signal.aborted) {
          const start = cursor.current;
          const res = await fetch(withBase("/relay/api/jobs/" + encodeURIComponent(job) + "/view?offset=" + start), {
            cache: "no-store",
            signal,
          });
          if (!res.ok) {
            if ([401, 403, 404].includes(res.status)) return;
            throw Error();
          }
          const page: Schemas["JobShown"] = await res.json();
          if (signal.aborted || cursor.current !== start) return;
          if (!page.job || !Number.isSafeInteger(page.next) || start === undefined || page.next <= start) throw Error();
          cursor.current = page.next;
          const added = page.job.events ?? [];
          setTail((old) => {
            const all = [...old.events, ...added];
            const dropped = all.length > 1024;
            return { events: all.slice(-1024), next: page.next, start: dropped ? page.next - 1024 : old.start, dropped: old.dropped || dropped };
          });
          if (!page.more && page.next >= target) return;
        }
      } catch {
        if (!signal.aborted) retry = setTimeout(resume, 1500);
      }
    }
    void resume();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [id, next]);
  const events = next === undefined ? initial : tail.events;
  const offset = next === undefined ? undefined : tail.next;
  const [pausedAt, setPausedAt] = useState<number>();
  const [held, setHeld] = useState<JobEvent[] | null>(null);
  const [heldStart, setHeldStart] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState("");
  const [copied, setCopied] = useState(false);
  const well = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  const shown = held ?? events;
  const end = held ? pausedAt : offset;
  const earlier = held ? heldStart : tail.start;
  const log = id ? withBase("/relay/api/jobs/" + encodeURIComponent(id)) : "";
  async function older() {
    setLoading(true);
    setFailure("");
    try {
      const from = Math.max(0, earlier - 256);
      const res = await fetch(log + "/view?offset=" + from, { cache: "no-store" });
      if (!res.ok) throw Error();
      const page: Schemas["JobShown"] = await res.json();
      const lines = page.job.events?.slice(0, earlier - page.start);
      if (page.start !== from || page.next < earlier || !lines || lines.length !== earlier - from) throw Error();
      following.current = false;
      setHeldStart(page.start);
      setHeld([...lines, ...shown].slice(0, 1024));
      setPausedAt(end);
      if (well.current) well.current.scrollTop = 0;
    } catch {
      setFailure("Could not read earlier lines. Try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const el = well.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [shown]);

  function onScroll() {
    const el = well.current;
    if (el) following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  }

  async function copy() {
    await navigator.clipboard.writeText(shown.map((e) => `${clock(e.time)} ${e.msg}`).join("\n"));
    setCopied(true);
  }

  const waiting = held && offset !== undefined && pausedAt !== undefined ? offset - pausedAt : events.length - shown.length;
  return (
    <section aria-labelledby="log-title" className="grid gap-3">
      {log && next !== undefined ? (
        <div className="flex flex-wrap items-center gap-2 text-caption">
          {earlier > 0 ? (
            <>
              <span>
                {earlier} earlier {earlier === 1 ? "line" : "lines"} {tail.dropped && !held ? "dropped from view" : "not shown"}.
              </span>
              <Button variant="outline" disabled={loading} onClick={older}>
                Load earlier lines
              </Button>
            </>
          ) : null}
          {held && end !== undefined && heldStart + shown.length < end ? (
            <span>{end - heldStart - shown.length} later lines not shown.</span>
          ) : null}
          <a className="text-link underline" href={log + "/log"}>
            Full log
          </a>
          {failure ? <span role="status">{failure}</span> : null}
        </div>
      ) : null}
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
          {held ? (
            <Button
              variant="outline"
              disabled={loading}
              onClick={() => {
                following.current = true;
                setHeld(null);
              }}
            >
              <Play aria-hidden="true" />
              Resume
            </Button>
          ) : live ? (
            <Button
              variant="outline"
              onClick={() => {
                setPausedAt(offset);
                setHeldStart(tail.start);
                setHeld(events);
              }}
            >
              <Pause aria-hidden="true" />
              Pause
            </Button>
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
            <li key={earlier + i} className="flex gap-3">
              <time dateTime={e.time} className="shrink-0 text-syntax-time">
                {clock(e.time)}
              </time>
              <span className={`whitespace-pre-wrap break-all ${tones[lineTone(e.msg)]}`}>{e.msg}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground">Nothing yet.</p>
      )}
    </section>
  );
}
