"use client";

import { useState } from "react";
import { Act } from "@/components/act";
import type { FormAnswer } from "@/lib/forms";
import type { AvailabilityBody, AvailabilityEditor } from "./types";

const modes = [
  { value: "always", label: "Always" },
  { value: "custom", label: "Custom" },
  { value: "closed", label: "Closed" },
];

// The weekly Availability window of a card, as labd's editor holds it:
// always, closed, or days and one range of hours in the Mac's own clock.
export function AvailabilityForm({
  mac,
  editor,
  save,
}: {
  mac: string;
  editor: AvailabilityEditor;
  save: (body: AvailabilityBody) => Promise<FormAnswer>;
}) {
  const [mode, setMode] = useState(editor.mode || "always");
  const [days, setDays] = useState(() => new Set((editor.days ?? []).filter((d) => d.checked).map((d) => d.value)));
  const [from, setFrom] = useState(editor.from);
  const [to, setTo] = useState(editor.to);
  const id = `window-${mac}`;

  const body = (): AvailabilityBody =>
    mode === "custom"
      ? { mode, day: (editor.days ?? []).map((d) => d.value).filter((d) => days.has(d)), from, to }
      : { mode };

  return (
    <fieldset className="grid gap-3">
      <legend className="sr-only">Availability window of {mac}</legend>
      <div role="radiogroup" aria-label="Availability" className="flex flex-wrap gap-2">
        {modes.map((m) => (
          <label key={m.value} className="inline-flex items-center gap-2 text-ui">
            <input type="radio" name={`${id}-mode`} value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} />
            {m.label}
          </label>
        ))}
      </div>
      {mode === "custom" ? (
        <div className="grid gap-3">
          {editor.mixed_hours ? (
            <p className="text-caption text-ink-secondary">
              The window now has more than one range of hours ({editor.current_schedule}); saving Custom replaces them
              all with one.
            </p>
          ) : null}
          <div role="group" aria-label="Days" className="flex flex-wrap gap-3">
            {(editor.days ?? []).map((d) => (
              <label key={d.value} className="inline-flex items-center gap-1 text-ui">
                <input
                  type="checkbox"
                  value={d.value}
                  checked={days.has(d.value)}
                  onChange={(e) => {
                    const next = new Set(days);
                    if (e.target.checked) next.add(d.value);
                    else next.delete(d.value);
                    setDays(next);
                  }}
                />
                {d.label}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-ui">
              From
              <input
                type="time"
                name="from"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="h-8 rounded-md border border-input bg-transparent px-2 font-mono text-id"
              />
            </label>
            <label className="inline-flex items-center gap-2 text-ui">
              To
              <input
                type="time"
                name="to"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="h-8 rounded-md border border-input bg-transparent px-2 font-mono text-id"
              />
            </label>
            {editor.zone ? <span className="text-caption text-muted-foreground">{editor.zone}</span> : null}
          </div>
        </div>
      ) : null}
      <Act
        label="Save"
        says={`Times are in the Mac's own clock${editor.zone ? ` (${editor.zone})` : ""}, and the window takes effect at its next check-in. Outside it the Mac takes no job and no Lease.`}
        run={() => save(body())}
      />
    </fieldset>
  );
}
