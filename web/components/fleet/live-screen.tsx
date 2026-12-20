"use client";

import { Expand, X } from "lucide-react";
import { useRef } from "react";
import { endLease, hardReset, takeLease } from "@/app/(lab)/fleet/actions";
import { Button } from "@/components/ui/button";
import type { LiveData, LiveFence } from "@/lib/fleet/types";
import { Ask } from "./ask";

// In place of the Mac's screen and journal for one who may watch it only
// under their own Lease and holds none: how to take one, or why it takes
// none now. Its button is FenceTake, set beside it.
export function Fenced({ name, fence }: { name: string; fence: LiveFence }) {
  return (
    <div className="grid gap-3 rounded-md border border-rule-essential bg-panel-log p-4">
      <p className="text-ink-body">
        {fence.Holder
          ? `${name}'s screen and journal are for @${fence.Holder}, who holds its Lease${fence.Until ? ` until ${fence.Until}` : ""}.`
          : `You need your own Lease on ${name} to watch its screen and journal.`}
      </p>
      {fence.Holder ? null : fence.CanLease ? (
        <p className="text-caption text-ink-secondary">
          Take one below, or with <code className="font-mono text-id">lab lease {name}</code>.
        </p>
      ) : fence.Why ? (
        <p className="text-caption text-ink-secondary">It takes no Lease now: {fence.Why}.</p>
      ) : null}
    </div>
  );
}

// The fence's Take a Lease, kept apart from Fenced so that it outlives the
// answer it brings: the screen takes the fence's place, and its Undo stays.
// Set it where it stays put whatever the fence shows.
export function FenceTake({ name, fence }: { name: string; fence: LiveFence | null | undefined }) {
  return (
    <Ask
      gone={!fence || !!fence.Holder || !fence.CanLease}
      label="Take a Lease"
      name={`Take a Lease on ${name}`}
      primary
      act={() => takeLease(name, 0)}
      undo={() => endLease(name)}
    />
  );
}

// The Mac's latest kept screen in a 16∶9 well, with a button that opens it
// large. The page fetches it again as the Mac changes.
export function LiveScreen({ name, live, src, level = 3 }: { name: string; live: LiveData; src: string; level?: 2 | 3 }) {
  const H = level === 2 ? "h2" : "h3";
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const alt = `${name}'s screen${live.ScreenAt ? `, kept ${live.ScreenAt}` : ""}`;
  return (
    <section aria-labelledby={`screen-${name}`} className="grid gap-2">
      <div className="flex items-center gap-2">
        <H id={`screen-${name}`} className="text-panel font-medium">
          Live screen
        </H>
        {live.ScreenAt ? <span className="font-mono text-id text-muted-foreground">{live.ScreenAt}</span> : null}
        {src ? (
          <Button
            ref={opener}
            variant="ghost"
            size="icon"
            className="ml-auto"
            aria-label={`Open ${name}'s screen large`}
            onClick={() => dialog.current?.showModal()}
          >
            <Expand aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      <div className="grid aspect-video place-items-center overflow-hidden rounded-md border bg-panel-log">
        {src ? (
          // A kept screen is labd's file, fetched through the relay: not one Next can size.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={alt} className="size-full object-contain" />
        ) : (
          <p className="px-4 text-center text-caption text-muted-foreground">{live.NotNow || "No screen is kept yet."}</p>
        )}
      </div>
      {live.ViewOnly ? <p className="text-caption text-muted-foreground">View only: the lab captures the screen as its jobs run.</p> : null}
      {live.NotNow && src ? <p className="text-caption text-ink-secondary">{live.NotNow}</p> : null}
      {src ? (
        <dialog
          ref={dialog}
          aria-label={alt}
          onClose={() => opener.current?.focus()}
          className="m-auto w-[min(92vw,1280px)] rounded-md border bg-popover p-3 text-foreground shadow-popover backdrop:bg-canvas/80"
        >
          <div className="mb-2 flex items-center gap-2">
            <p className="text-panel font-medium">{alt}</p>
            <Button variant="ghost" size="icon" className="ml-auto" aria-label="Close" onClick={() => dialog.current?.close()}>
              <X aria-hidden="true" />
            </Button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" className="aspect-video w-full object-contain" />
        </dialog>
      ) : null}
    </section>
  );
}

// The Mac's journal as labd read it from the Mac now, newest last.
export function Journal({ name, text, level = 3 }: { name: string; text: string; level?: 2 | 3 }) {
  const H = level === 2 ? "h2" : "h3";
  const lines = text.split("\n").filter(Boolean);
  return (
    <section aria-labelledby={`journal-${name}`} className="grid gap-2">
      <H id={`journal-${name}`} className="text-panel font-medium">
        Journal
      </H>
      {lines.length ? (
        <ol tabIndex={0} aria-label={`${name}'s journal`} className="max-h-80 overflow-y-auto rounded-md border bg-panel-log p-3 font-mono text-data">
          {lines.map((l, i) => {
            const [time, ...rest] = l.split(" ");
            return (
              <li key={i} className="flex gap-3">
                <span className="shrink-0 text-syntax-time">{time}</span>
                <span className="text-syntax-output">{rest.join(" ")}</span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-muted-foreground">Nothing yet.</p>
      )}
    </section>
  );
}

// Hard reset, asked twice with labd's sentence, which names the Mac; greyed
// with labd's words where it cannot be sent now.
export function HardReset({ name, sentence, why }: { name: string; sentence: string; why?: string }) {
  return (
    <Ask
      label="Hard reset"
      name={`Hard reset ${name}`}
      sentence={sentence || `Hard reset: ${name} is forced to restart now, whatever it is doing`}
      go={`Hard reset ${name}`}
      risky
      why={why || undefined}
      act={() => hardReset(name)}
    />
  );
}
