"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { LogReply } from "@/app/(lab)/builds/[id]/actions";
import { open } from "./words";

// The most of a log the page keeps while it follows one.
const kept = 400;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A build's log as it is written: while the build is queued or running, the
// page asks labd for what came after the end it has, and when the build's
// state changes it reads the page again, so its state and facts follow.
export function BuildLog({
  id,
  lines: first,
  partial = false,
  offset: from,
  state: was,
  more,
  quiet = 2_000,
}: {
  id: string;
  lines: string[];
  partial?: boolean;
  offset: number;
  state: string;
  more: (id: string, offset: number) => Promise<LogReply>;
  // How long to wait after an answer with nothing new.
  quiet?: number;
}) {
  const router = useRouter();
  // Reading the page again is no reason to start following the log again.
  const reread = useEffectEvent(() => router.refresh());
  const [lines, setLines] = useState(first);
  const [state, setState] = useState(was);
  // Where the log the page shows ends, and the state it began following in:
  // the page read again brings a newer end, which the lines shown have not
  // reached, so following goes on from its own.
  const [start] = useState({ from, was, partial });
  // The page read again hands a new function for the same question: it is
  // asked from where the log has got to, not started again.
  const ask = useRef(more);
  useEffect(() => {
    ask.current = more;
  });
  const [trouble, setTrouble] = useState("");
  const well = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!open(start.was)) return;
    let stop = false;
    let offset = start.from;
    let unfinished = start.partial;
    let now = start.was;
    void (async () => {
      while (!stop && open(now)) {
        const r = await ask.current(id, offset);
        if (stop) return;
        if (!r.ok) {
          setTrouble(r.sentence);
          await pause(quiet * 5);
          continue;
        }
        setTrouble("");
        const text = r.text;
        offset = r.offset;
        if (text) {
          const added = text.split("\n");
          if (added.at(-1) === "") added.pop();
          const continuing = unfinished;
          unfinished = !text.endsWith("\n");
          setLines((had) => {
            const next = [...had];
            if (continuing) next.push((next.pop() ?? "") + added[0]);
            return next.concat(continuing ? added.slice(1) : added).slice(-kept);
          });
        }
        if (r.state !== now) {
          now = r.state;
          setState(r.state);
          reread();
        }
        if (!text) await pause(quiet);
      }
    })();
    return () => {
      stop = true;
    };
  }, [id, start, quiet]);

  // Follow the end, unless the reader has scrolled up to read.
  useEffect(() => {
    const el = well.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 48) el.scrollTop = el.scrollHeight;
  }, [lines]);

  return (
    <div className="grid gap-2">
      <p role="status" className="text-caption text-muted-foreground">
        {open(state) ? `The build is ${state}: its log follows as it is written.` : `The build is ${state}.`}
      </p>
      {trouble && (
        <p role="alert" className="text-caption text-destructive">
          {trouble}
        </p>
      )}
      {lines.length ? (
        <pre
          ref={well}
          tabIndex={0}
          aria-label="The build's log"
          className="max-h-96 overflow-auto rounded-md border bg-panel-log p-3 font-mono text-data text-syntax-output"
        >
          {lines.join("\n")}
        </pre>
      ) : (
        <p className="text-muted-foreground">No log yet.</p>
      )}
    </div>
  );
}
