"use client";

import { useState } from "react";
import { endLease, type JobAsked, provingReset, queueJob, takeLease, undoJob } from "@/app/(lab)/fleet/actions";
import type { Done, MacActs, MacRow } from "@/lib/fleet/types";
import { HardReset } from "./live-screen";
import { Ask } from "./ask";

const field = "h-8 rounded-md border border-input bg-card px-2 text-ui text-foreground";

function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-caption text-ink-secondary">
      {label}
      {children}
    </label>
  );
}

// Where labd refuses an act for want of the viewer's own Lease, its words
// say the command; the button under them takes one, where labd would give
// one now. It stays put as the act's form takes the refusal's place, so its
// Undo outlives the answer.
function TakeOne({ row, why }: { row: MacRow; why: string }) {
  return (
    <Ask
      gone={!why || !row.can_lease || !/`lab lease /.test(why)}
      label="Take a Lease"
      name={`Take a Lease on ${row.name}`}
      act={() => takeLease(row.name, 0)}
      undo={() => endLease(row.name)}
      says="then come back to this."
    />
  );
}

function Act({
  id,
  title,
  about,
  why,
  row,
  children,
}: {
  id: string;
  title: string;
  about: string;
  why: string | undefined;
  row: MacRow;
  children: React.ReactNode;
}) {
  if (why === undefined) return null;
  return (
    <section aria-labelledby={`${id}-title`} className="grid gap-2 border-t border-rule-grid pt-4 first:border-t-0 first:pt-0">
      <h3 id={`${id}-title`} className="text-ui font-medium">
        {title}
      </h3>
      <p className="text-caption text-ink-secondary">{about}</p>
      {why ? (
        <p className="text-caption text-ink-body">
          <span className="sr-only">Not now: </span>
          {why}
        </p>
      ) : (
        children
      )}
      <TakeOne row={row} why={why} />
    </section>
  );
}

const undoQueued = (d: Extract<Done, { done: true }>) =>
  d.job ? undoJob(d.job) : Promise.resolve<Done>({ done: false, said: "Nothing to undo." });

// What the viewer may do on a Mac beyond its Lease, as labd answers it
// (acts): each act labd offers, with its form, or labd's words for why not
// now. A job offers Undo while it waits; a reset is asked twice.
export function MacActions({ row, acts, resetSentence }: { row: MacRow; acts: MacActs; resetSentence: string }) {
  const name = row.name;
  const [kernel, setKernel] = useState("");
  const [cmdline, setCmdline] = useState("");
  const [before, setBefore] = useState("current");
  const [after, setAfter] = useState("");
  const [tier, setTier] = useState("default");
  const [release, setRelease] = useState("");
  const [port, setPort] = useState("left");
  const job = (asked: JobAsked) => queueJob(name, asked);

  const offered = Object.values(acts).some((v) => v !== undefined);
  if (!offered) return null;

  return (
    <div className="grid gap-4">
      <Act id="run" title="Run" about="A known-good run: boot-health and the lab's tests on its Known-good kernel." why={acts.run} row={row}>
        <Ask label="Run" name={`Run on ${name}`} act={() => job({ kind: "run", tests: [] })} undo={undoQueued} />
      </Act>
      <Act
        id="boot"
        title="Boot a kernel once"
        about="Boots the kernel named once; the Mac returns to its Known-good kernel afterwards."
        why={acts.boot}
        row={row}
      >
        <div className="flex flex-wrap items-end gap-3">
          <Labelled label="Kernel">
            <input
              value={kernel}
              onChange={(e) => setKernel(e.currentTarget.value)}
              placeholder="Kernel artifact SHA-256"
              className={`${field} font-mono`}
            />
          </Labelled>
          <Labelled label="Arguments (optional)">
            <input value={cmdline} onChange={(e) => setCmdline(e.currentTarget.value)} className={`${field} font-mono`} />
          </Labelled>
          <Ask
            label="Boot a kernel once"
            name={`Boot a kernel once on ${name}`}
            check={() => (kernel.trim() ? "" : "Say which kernel to boot.")}
            act={() => job({ kind: "boot", kernel, cmdline })}
            undo={undoQueued}
          />
        </div>
      </Act>
      <Act
        id="compare"
        title="Compare"
        about="Runs one package set against another on this Mac; it takes the Lease itself when the Mac is free."
        why={acts.compare}
        row={row}
      >
        <div className="flex flex-wrap items-end gap-3">
          <Labelled label="Before">
            <input value={before} onChange={(e) => setBefore(e.currentTarget.value)} className={`${field} font-mono`} />
          </Labelled>
          <Labelled label="After">
            <input value={after} onChange={(e) => setAfter(e.currentTarget.value)} placeholder="a set's name" className={`${field} font-mono`} />
          </Labelled>
          <Labelled label="Tier">
            <select value={tier} onChange={(e) => setTier(e.currentTarget.value)} className={field}>
              <option value="default">Default</option>
              <option value="extended">Extended</option>
            </select>
          </Labelled>
          <Ask
            label="Compare"
            name={`Compare on ${name}`}
            check={() => (before.trim() && after.trim() ? "" : "A Compare needs a set before and a set after.")}
            act={() => job({ kind: "compare", before, after, tier })}
            undo={undoQueued}
          />
        </div>
      </Act>
      <Act
        id="performance"
        title="Performance rerun"
        about="Measures a Release again on this Mac; its values replace the last only if it succeeds."
        why={acts.performance}
        row={row}
      >
        <div className="flex flex-wrap items-end gap-3">
          <Labelled label="Release">
            <input
              value={release}
              onChange={(e) => setRelease(e.currentTarget.value)}
              placeholder="6.18.4-aurora7"
              className={`${field} font-mono`}
            />
          </Labelled>
          <Ask
            label="Rerun"
            name={`Performance rerun on ${name}`}
            check={() => (release.trim() ? "" : "Say which Release to measure again.")}
            act={() => job({ kind: "performance", release })}
            undo={undoQueued}
          />
        </div>
      </Act>
      <Act
        id="reset"
        title="Hard reset"
        about="Restarts the Mac from outside it, through its cable on the lab server."
        why={acts.reset}
        row={row}
      >
        <HardReset name={name} sentence={resetSentence} />
      </Act>
      <Act
        id="prove"
        title="Proving reset"
        about="A Hard reset aimed at one cable, to show which Mac is on it: it counts only if this Mac returns and no other restarts."
        why={acts.prove}
        row={row}
      >
        <div className="flex flex-wrap items-end gap-3">
          <Labelled label="Cable">
            <select ref={el => { if (el) el.dataset.ready = ""; }} value={port} onChange={(e) => setPort(e.currentTarget.value)} className={field}>
              <option value="left">Left</option>
              <option value="middle">Middle</option>
              <option value="right">Right</option>
            </select>
          </Labelled>
          <Ask
            label="Proving reset"
            name={`Proving reset for ${name}`}
            sentence={`Proving reset: whatever Mac is on the ${port} cable is forced to restart now`}
            go="Send the Proving reset"
            risky
            act={() => provingReset(name, port)}
          />
        </div>
      </Act>
    </div>
  );
}
