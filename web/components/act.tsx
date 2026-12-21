"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { asked, type FormAnswer, refused } from "@/lib/forms";
import { cn } from "@/lib/utils";

type Props = {
  // The button's word, and the name a screen reader hears when the word
  // alone does not say which thing it acts on.
  label: ReactNode;
  name?: string;
  // What pressing it does, said beside it before it is pressed.
  says?: ReactNode;
  // Sends the form to labd; confirm is the second press.
  run: (confirm: boolean) => Promise<FormAnswer>;
  // Once labd has done it; by default the page is fetched again.
  onDone?: () => void;
  variant?: "default" | "outline" | "destructive";
  disabled?: boolean;
  className?: string;
};

// One of a page's buttons that sends a form to labd. When labd answers with
// a sentence to confirm, the button turns into that sentence, which a second
// press confirms, beside "Leave it as it is". A refusal is said in labd's
// words.
export function Act({ label, name, says, run, onDone, variant = "outline", disabled, className }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [sentence, setSentence] = useState<string>();
  const [refusal, setRefusal] = useState<string>();

  const action = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (!busy && (sentence !== undefined || returning.current)) {
      action.current?.focus();
      returning.current = false;
    }
  }, [busy, sentence]);

  function keep() {
    returning.current = true;
    setSentence(undefined);
  }

  async function send(confirm: boolean) {
    setBusy(true);
    setRefusal(undefined);
    try {
      const answer = await run(confirm);
      if (refused(answer)) {
        setSentence(undefined);
        setRefusal(answer.refused);
      } else if (asked(answer) && !confirm) {
        setSentence(answer.confirm);
      } else {
        setSentence(undefined);
        if (onDone) onDone();
        else router.refresh();
      }
    } catch {
      setRefusal("The lab's web could not send that: nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("grid gap-1", className)}>
      {sentence === undefined ? (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <Button ref={action} variant={variant} aria-label={name} disabled={disabled || busy} onClick={() => send(false)}>
            {label}
          </Button>
          {says ? <span className="text-caption text-ink-secondary">{says}</span> : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3" aria-live="polite" onKeyDown={event => { if (!busy && event.key === "Escape") keep(); }}>
          <Button ref={action} variant="destructive" className="h-auto min-h-8 py-1 whitespace-normal text-left" disabled={busy} onClick={() => send(true)}>
            {sentence}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={keep}>
            Leave it as it is
          </Button>
        </div>
      )}
      {refusal ? (
        <p role="alert" className="text-caption text-destructive">
          {refusal}
        </p>
      ) : null}
    </div>
  );
}
