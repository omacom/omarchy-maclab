"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { useCommand } from "@/components/shell/commands";
import { Button } from "@/components/ui/button";
import type { Done } from "@/lib/fleet/types";
import { cn } from "@/lib/utils";

// How long Undo stays, as the design's toasts do; hovering or focusing it
// holds it.
const undoFor = 5000;

type Props = {
  // The button's word, and the name a screen reader hears when the word
  // alone does not say which Mac it acts on.
  label: ReactNode;
  name?: string;
  // Asked twice: the first press says this sentence and offers go and
  // "Keep it"; only the second acts.
  sentence?: string;
  askLab?: boolean;
  go?: string;
  // With a sentence, a field for why, sent with the second press.
  askWhy?: boolean;
  risky?: boolean;
  primary?: boolean;
  act: (why: string) => Promise<Done>;
  // A safe action offers Undo for a few seconds once done.
  undo?: (done: Extract<Done, { done: true }>) => Promise<Done>;
  // Why it cannot be done now, in labd's words: the button is shown, greyed,
  // with why beside it.
  why?: string;
  // Beside the button, before it is pressed.
  says?: ReactNode;
  // Asked of the form the button sits in, before it acts; "" lets it go.
  check?: () => string;
  // gone hides the button but keeps what was said, Undo included: for a
  // button the answer it brings takes away (a Take a Lease beside a fence).
  gone?: boolean;
  className?: string;
};

// One action on a Mac. What labd answers is said in a polite live region,
// with Undo where the action is safe to undo, and the page asks labd again.
export function Ask({ label, name, sentence, askLab, go, askWhy, risky, primary, act, undo, why, says, check, gone, className }: Props) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  // Undo keeps the undo it was given when the action was done: after the
  // page asks labd again, the same button may stand for another action (Take
  // becomes Renew) and come with no undo of its own.
  const [said, setSaid] = useState<{ words: string; refused: boolean; undo?: () => Promise<Done> } | null>(null);
  const [undoable, setUndoable] = useState(false);
  const [held, setHeld] = useState(false);
  const [busy, start] = useTransition();
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const first = useRef<HTMLButtonElement>(null);
  const sure = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const whyId = useId();
  const press = useCallback(() => {
    const button = first.current;
    if (!button || button.disabled) return;
    const menu = button.closest("details");
    if (menu) menu.open = true;
    button.focus();
    button.click();
  }, []);
  const command = name ?? (typeof label === "string" ? label : undefined);
  useCommand(command && !why && !gone && !busy && !asking ? { label: command, run: press } : undefined);

  useEffect(() => {
    if (busy) return;
    if (asking) sure.current?.focus();
    else if (refocus.current) {
      refocus.current = false;
      first.current?.focus();
    }
  }, [asking, busy]);

  useEffect(() => {
    if (!undoable || held) return;
    const t = setTimeout(() => setUndoable(false), undoFor);
    return () => clearTimeout(t);
  }, [undoable, held]);

  function keep() {
    refocus.current = true;
    setAsking(false);
  }

  function run() {
    const stop = check?.() ?? "";
    if (stop) {
      setSaid({ words: stop, refused: true });
      return;
    }
    start(async () => {
      let done: Done;
      try {
        done = await act(askLab ? (asking ? confirmation : "") : reason);
        if (askLab && !done.done && done.confirm) {
          setSaid(null);
          setConfirmation(done.confirm);
          setAsking(true);
          return;
        }
      } catch {
        done = { done: false, said: "The lab's web could not send that: nothing has changed." };
      }
      refocus.current = asking;
      setAsking(false);
      setReason("");
      setSaid({ words: done.said, refused: !done.done, undo: done.done && undo ? () => undo(done) : undefined });
      setUndoable(done.done && !!undo);
      if (done.done) router.refresh();
    });
  }

  function undoIt(asked: () => Promise<Done>) {
    start(async () => {
      let back: Done;
      try {
        back = await asked();
      } catch {
        back = { done: false, said: "The lab's web could not send that: nothing has changed." };
      }
      setUndoable(false);
      setSaid({ words: back.said, refused: !back.done });
      router.refresh();
    });
  }

  return (
    <div className={cn("grid gap-2", className)}>
      {gone ? null : !asking ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button
            ref={first}
            variant={primary ? "default" : risky ? "destructive" : "outline"}
            aria-label={name}
            aria-describedby={why ? whyId : undefined}
            disabled={busy || !!why}
            onClick={() => (sentence && !askLab ? setAsking(true) : run())}
          >
            {label}
          </Button>
          {why ? (
            <span id={whyId} className="text-caption text-ink-secondary">
              {why}
            </span>
          ) : says ? (
            <span className="text-caption text-ink-secondary">{says}</span>
          ) : null}
        </div>
      ) : (
        <div
          role="group"
          aria-label={`Confirm: ${name ?? String(label)}`}
          className="grid gap-3 rounded-md border border-rule-essential p-3"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              keep();
            }
          }}
        >
          <p className="text-ink-body">{askLab ? confirmation : sentence}</p>
          {askWhy ? (
            <label className="grid gap-1 text-caption text-ink-secondary">
              Why (kept in the Lease record)
              <input
                value={reason}
                onChange={(e) => setReason(e.currentTarget.value)}
                maxLength={200}
                className="h-8 rounded-md border border-input bg-card px-2 text-ui text-foreground"
              />
            </label>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button ref={sure} variant={risky ? "destructive" : "outline"} onClick={run} disabled={busy}>
              {go ?? label}
            </Button>
            <Button variant="ghost" onClick={keep} disabled={busy}>
              Keep it
            </Button>
          </div>
        </div>
      )}
      <div role="status" aria-live="polite" className="empty:hidden">
        {said ? (
          <p
            className={cn(
              "flex flex-wrap items-center gap-3 rounded-md bg-panel-toast px-3 py-2 shadow-popover",
              said.refused ? "text-result-failed" : "text-ink-body",
            )}
            onMouseEnter={() => setHeld(true)}
            onMouseLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
          >
            {said.refused ? null : <Check aria-hidden="true" className="size-4 text-result-passed" />}
            <span>{said.words}</span>
            {said.undo && undoable ? (
              <Button variant="ghost" onClick={() => undoIt(said.undo!)} disabled={busy}>
                Undo
              </Button>
            ) : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}
