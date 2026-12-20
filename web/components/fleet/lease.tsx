"use client";

import { useState } from "react";
import { endLease, takeLease } from "@/app/(lab)/fleet/actions";
import type { MacRow } from "@/lib/fleet/types";
import { Ask } from "./ask";

// Who holds a Mac's Lease until when, in words.
export function Holder({ row }: { row: Pick<MacRow, "holder" | "until" | "mine"> }) {
  if (!row.holder) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="grid">
      <span className="text-ink-body">{row.mine ? "You" : `@${row.holder}`}</span>{" "}
      {row.until ? <span className="text-caption text-muted-foreground">until {row.until}</span> : null}
    </span>
  );
}

// A Mac's Lease and its buttons, as labd offers them to the viewer: Take
// (with Undo), Renew, End (asked twice), and for who may, End another
// person's Lease, saying why. With hours, a Maintainer chooses how long.
export function LeaseControls({
  row,
  endOthers,
  hours: offerHours = false,
  compact = false,
}: {
  row: MacRow;
  // labd's word on ending another person's Lease: undefined is not offered.
  endOthers?: string;
  hours?: boolean;
  compact?: boolean;
}) {
  const [hours, setHours] = useState(4);
  const name = row.name;
  const picker = offerHours ? (
    <label className="flex items-center gap-2 text-caption text-ink-secondary">
      For
      <select
        value={hours}
        onChange={(e) => setHours(Number(e.currentTarget.value))}
        className="h-8 rounded-md border border-input bg-card px-2 text-ui text-foreground"
      >
        {[1, 2, 4, 8, 12, 24].map((h) => (
          <option key={h} value={h}>
            {h} {h === 1 ? "hour" : "hours"}
          </option>
        ))}
      </select>
    </label>
  ) : null;

  return (
    <div className="grid gap-3">
      {compact ? null : (
        <p className="text-ink-body">
          {row.mine ? (
            <>You hold its Lease{row.until ? ` until ${row.until}` : ""}.</>
          ) : row.holder ? (
            <>
              Leased by @{row.holder}
              {row.holder_kind ? <span className="text-muted-foreground"> ({row.holder_kind})</span> : null}
              {row.until ? ` until ${row.until}` : ""}.
            </>
          ) : (
            <>Nobody holds its Lease.</>
          )}
        </p>
      )}
      {row.mine ? (
        <div className="flex flex-wrap items-start gap-3">
          {picker}
          {/* Renew stands where Take stood, under one key, so that Take's Undo outlives the answer that turns it into Renew. */}
          <Ask key="lease" label="Renew" name={`Renew the Lease on ${name}`} act={() => takeLease(name, offerHours ? hours : 0)} />
          <Ask
            label="End the Lease"
            name={`End the Lease on ${name}`}
            sentence={`Release: your Lease on ${name} ends now, and your jobs still waiting on it are canceled.`}
            go="End my Lease"
            risky
            act={() => endLease(name)}
          />
        </div>
      ) : row.can_lease ? (
        <div className="flex flex-wrap items-start gap-3">
          {picker}
          <Ask
            key="lease"
            label="Take a Lease"
            name={`Take a Lease on ${name}`}
            primary
            act={() => takeLease(name, offerHours ? hours : 0)}
            undo={() => endLease(name)}
            says={row.warning ? `Beware: ${row.warning}.` : undefined}
          />
        </div>
      ) : row.why ? (
        <Ask label="Take a Lease" name={`Take a Lease on ${name}`} act={() => takeLease(name, 0)} why={`It takes no Lease now: ${row.why}.`} />
      ) : null}
      {endOthers !== undefined && row.holder && !row.mine ? (
        <Ask
          label={`End @${row.holder}'s Lease`}
          name={`End @${row.holder}'s Lease on ${name}`}
          sentence={`End @${row.holder}'s Lease on ${name} now: their jobs still waiting on it are canceled, and the end is kept in the Lease record with your name.`}
          go="End their Lease"
          askWhy
          risky
          why={endOthers || undefined}
          act={(why) => endLease(name, true, why)}
        />
      ) : null}
    </div>
  );
}
