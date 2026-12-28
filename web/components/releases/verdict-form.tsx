"use client";

import { useState } from "react";
import type { Verdict } from "@/app/(lab)/releases/data";
import { type Reply, Twice, useTwice } from "@/components/ask-twice";
import { Button } from "@/components/ui/button";

// The verdict's note and its buttons: Record for the first verdict or one
// after a revoke, Change and Revoke over a verdict that stands. labd states
// what the verdict rests on, and asks again, before it records anything.
export function VerdictForm({
  change,
  revoke,
  send,
}: {
  change: boolean;
  revoke: boolean;
  send: (state: Verdict, confirm: boolean, note: string) => Promise<Reply>;
}) {
  const twice = useTwice();
  const [note, setNote] = useState("");
  const buttons: { state: Verdict; label: string; danger?: boolean }[] = change
    ? [
        { state: "qualified", label: "Change to qualified" },
        { state: "not_qualified", label: "Change to not qualified" },
      ]
    : [
        { state: "qualified", label: "Record qualified" },
        { state: "not_qualified", label: "Record not qualified" },
      ];
  if (revoke) buttons.push({ state: "revoked", label: "Revoke", danger: true });
  return (
    <Twice twice={twice}>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const state = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value as Verdict;
          const said = note.trim();
          void twice.ask((confirm) => send(state, confirm, said));
        }}
      >
        <input
          aria-label="Note (required)"
          placeholder="note: say why (required)"
          required
          maxLength={1000}
          autoComplete="off"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="h-8 w-80 max-w-full rounded-md border border-input bg-surface-inset px-3 text-ui placeholder:text-muted-foreground"
        />
        {buttons.map((b) => (
          <Button key={b.state} type="submit" value={b.state} variant={b.danger ? "destructive" : "outline"} disabled={twice.step.at === "sending"}>
            {b.label}
          </Button>
        ))}
      </form>
    </Twice>
  );
}
