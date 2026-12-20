"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { Acted } from "@/lib/results/played";

// An action asked twice: the first press says what it will do and offers
// to go ahead or keep things as they are; only the second acts. An action
// labd itself asks twice for (delete) takes labd's sentence for the second
// press. What labd answers is said in a polite live region, and the page
// refetches.

export type Step = { label: string; sentence?: string; go: string; risky?: boolean; act: (confirm: boolean) => Promise<Acted> };

export function AskTwice({ steps, name }: { steps: Step[]; name: string }) {
  const router = useRouter();
  const [asking, setAsking] = useState<{ step: Step; sentence: string } | null>(null);
  const [said, setSaid] = useState("");
  const [busy, start] = useTransition();
  const go = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // The step whose button the keyboard goes back to once its question goes.
  const back = useRef<string | null>(null);

  // The keyboard goes to the second press once it can be pressed: while
  // labd is still being asked, the button is disabled and takes no focus.
  useEffect(() => {
    if (asking && !busy) go.current?.focus();
    if (!asking && back.current) {
      box.current?.querySelector<HTMLButtonElement>(`[data-step="${back.current}"]`)?.focus();
      back.current = null;
    }
  }, [asking, busy]);

  const answer = (acted: Acted, step: Step) => {
    if ("asked" in acted) {
      setAsking({ step, sentence: acted.asked });
      return;
    }
    back.current = step.label;
    setAsking(null);
    if ("refused" in acted) {
      setSaid(acted.refused);
      return;
    }
    setSaid(`${step.go}: done.`);
    router.refresh();
  };

  const first = (step: Step) => {
    setSaid("");
    if (step.sentence) {
      setAsking({ step, sentence: step.sentence });
      return;
    }
    start(async () => answer(await step.act(false), step));
  };

  const second = () => {
    if (!asking) return;
    const { step } = asking;
    start(async () => answer(await step.act(true), step));
  };

  const keep = () => {
    back.current = asking?.step.label ?? null;
    setAsking(null);
  };

  return (
    <div ref={box} className="grid gap-1">
      {asking ? (
        <div
          role="group"
          aria-label={`Confirm: ${asking.step.label} ${name}`}
          className="flex flex-wrap items-center gap-2"
          onKeyDown={(e) => {
            if (e.key === "Escape") keep();
          }}
        >
          <span className="text-caption">{asking.sentence}?</span>
          <Button ref={go} variant={asking.step.risky ? "destructive" : "outline"} disabled={busy} onClick={second}>
            {asking.step.go}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={keep}>
            Keep it
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {steps.map((step) => (
            <Button
              key={step.label}
              data-step={step.label}
              variant={step.risky ? "destructive" : "outline"}
              disabled={busy}
              aria-label={`${step.label} ${name}`}
              onClick={() => first(step)}
            >
              {step.label}
            </Button>
          ))}
        </div>
      )}
      <p aria-live="polite" className="text-caption text-muted-foreground">
        {said}
      </p>
    </div>
  );
}
