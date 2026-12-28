"use client";

import { useRefresh } from "@/lib/live";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// What a write answers the button that sent it: the sentence labd asks to
// confirm, done, or labd's refusal in its own words.
export type Reply =
  | { ok: true; confirm: string; warnings?: string[] | null }
  | { ok: true; done: true; said?: string; replace?: string }
  | { ok: false; sentence: string };

// A write sent with confirm false, then with confirm true once the person has
// read what it does.
export type Send = (confirm: boolean) => Promise<Reply>;

type Step =
  | { at: "idle" }
  | { at: "sending" }
  | { at: "armed"; sentence: string; warnings: string[]; send: Send }
  | { at: "refused"; sentence: string }
  | { at: "done"; said: string };

// Asking twice: the first press asks labd, which states what the write does
// (or the page states it, where labd does not ask itself); the second, on
// that sentence, does it. Nothing changes before the second.
export function useTwice() {
  const router = useRouter();
  const refresh = useRefresh();
  const [step, setStep] = useState<Step>({ at: "idle" });
  // The control the person asked from, focused again if they leave it as it is.
  const from = useRef<HTMLElement | null>(null);

  const settle = (reply: Reply, send: Send) => {
    if (!reply.ok) setStep({ at: "refused", sentence: reply.sentence });
    else if ("confirm" in reply) setStep({ at: "armed", sentence: reply.confirm, warnings: reply.warnings ?? [], send });
    else {
      setStep({ at: "done", said: reply.said || "Done." });
      if (reply.replace) router.replace(reply.replace);
      else refresh();
    }
  };

  const ask = async (send: Send, sentence?: string) => {
    from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (sentence) {
      setStep({ at: "armed", sentence, warnings: [], send });
      return;
    }
    setStep({ at: "sending" });
    settle(await send(false), send);
  };

  const confirm = async () => {
    if (step.at !== "armed") return;
    const { send } = step;
    setStep({ at: "sending" });
    settle(await send(true), send);
  };

  const back = useRef(false);
  useEffect(() => {
    if (back.current && step.at === "idle") from.current?.focus();
    back.current = false;
  }, [step.at]);
  // Left as it is: the focus goes back where it was.
  const reset = () => {
    back.current = true;
    setStep({ at: "idle" });
  };

  return { step, ask, confirm, reset };
}

// The second asking and what came of it: the sentence as the button that
// confirms it, labd's refusal, or done.
export function Twice({ twice, children }: { twice: ReturnType<typeof useTwice>; children: ReactNode }) {
  const { step, confirm, reset } = twice;
  const armed = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (step.at === "armed") armed.current?.focus();
  }, [step.at]);

  const asking =
    step.at === "armed" ? (
      <div className="grid justify-items-start gap-2 rounded-md border border-rule-warning bg-panel-warning p-3">
        <p className="text-caption text-ink-secondary">Nothing has changed yet.</p>
        {step.warnings.map((w) => (
          <p key={w} className="text-caption text-warning">
            Warning: {w}
          </p>
        ))}
        <Button ref={armed} variant="destructive" className="h-auto min-h-8 py-1 whitespace-normal text-left" onClick={confirm}>
          {step.sentence}
        </Button>
        <button type="button" className="text-caption text-link hover:text-link-hover" onClick={reset}>
          Leave it as it is
        </button>
      </div>
    ) : null;
  return (
    <div className="grid justify-items-start gap-1">
      {asking}
      <div hidden={!!asking} className="contents">
        {children}
      </div>
      {step.at === "refused" && (
        <p role="alert" className="text-caption text-destructive">
          {step.sentence}
        </p>
      )}
      <span role="status" className={cn("text-caption text-result-passed", step.at !== "done" && "sr-only")}>
        {step.at === "done" ? step.said : ""}
      </span>
    </div>
  );
}

// One action that asks twice, with at most one field of its own: the reason
// of a Block, the why of an ended Lease, a cap.
export function Ask({
  label,
  send,
  sentence,
  valued,
  danger,
  field,
}: {
  label: string;
  send: (confirm: boolean, value: string) => Promise<Reply>;
  // Stated here before anything is sent, for a write labd does not ask
  // twice about itself; valued, once the field holds a value, names it
  // where it says {value}.
  sentence?: string;
  valued?: string;
  danger?: boolean;
  field?: { label: string; placeholder?: string; maxLength?: number; numeric?: boolean; required?: boolean };
}) {
  const twice = useTwice();
  const [value, setValue] = useState("");
  const busy = twice.step.at === "sending";
  return (
    <Twice twice={twice}>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const said = value.trim();
          if (field?.required && !said) return;
          void twice.ask((confirm) => send(confirm, said), said && valued ? valued.replaceAll("{value}", said) : sentence);
        }}
      >
        {field && (
          <input
            aria-label={field.label}
            placeholder={field.placeholder}
            maxLength={field.maxLength}
            inputMode={field.numeric ? "numeric" : undefined}
            required={field.required}
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={cn(
              "h-8 rounded-md border border-input bg-surface-inset px-3 text-ui placeholder:text-muted-foreground",
              field.numeric ? "w-20" : "w-56",
            )}
          />
        )}
        <Button type="submit" variant={danger ? "destructive" : "outline"} disabled={busy}>
          {label}
        </Button>
      </form>
    </Twice>
  );
}
