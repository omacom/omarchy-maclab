"use client";

import { useState } from "react";
import { changeWindow, markCounted, markHandle } from "@/app/(lab)/fleet/actions";
import { AvailabilityForm } from "@/components/my-macs/availability";
import type { MacPageData } from "@/lib/fleet/types";
import { Ask } from "./ask";

// What a Maintainer marks on a Mac, its handle and, on a Volunteer's Mac,
// whether it is Counted; and Admin's override of a Volunteer's Mac's
// Availability window. Each shows only where labd offers it.
export function Marks({ page, handle }: { page: MacPageData; handle: string | undefined }) {
  const name = page.Mac.name;
  const [asked, setAsked] = useState(page.Mac.handle?.handle ?? "");
  const [replace, setReplace] = useState(false);
  const editor = page.Admin ? page.Facts.Availability : null;
  if (handle === undefined && !page.MayCount && !editor) return null;
  return (
    <section aria-labelledby="marks-title" className="lab-panel grid content-start gap-4">
      <h2 id="marks-title" className="text-panel font-medium">
        Marks
      </h2>
      {handle !== undefined ? (
        <div className="grid gap-2">
          <p className="text-caption text-ink-secondary">
            Mac handle: {page.Mac.handle?.words ?? "none"}. Every lab Mac&apos;s handle is public, with its state.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-caption text-ink-secondary">
              GitHub handle
              <input
                value={asked}
                onChange={(e) => setAsked(e.currentTarget.value)}
                className="h-8 rounded-md border border-input bg-card px-2 font-mono text-id text-foreground"
              />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              Replace a sign-in from the Mac
            </label>
            {page.Mac.handle?.handle ? (
              <Ask label="Refresh from GitHub" why={handle || undefined} act={() => markHandle(name, page.Mac.handle!.handle!, false, true)} />
            ) : null}
            <Ask
              sentence={replace ? `Replace the sign-in on ${name} with @${asked}?` : undefined}
              go="Replace the sign-in"
              label={`Mark ${name}'s handle`}
              name={`Mark ${name}'s handle`}
              why={handle || undefined}
              check={() => (asked.trim() ? "" : "Say which GitHub handle.")}
              act={() => markHandle(name, asked, replace)}
            />
          </div>
        </div>
      ) : null}
      {page.MayCount ? (
        <div className="grid gap-2">
          <p className="text-caption text-ink-secondary">{page.Facts.Counted}</p>
          {page.Facts.Marked ? (
            <Ask
              label={`Take ${name}'s Counted mark away`}
              name={`Take ${name}'s Counted mark away`}
              sentence={`${name}'s performance values leave the headline figures.`}
              go="Take it away"
              act={() => markCounted(name, false)}
              undo={() => markCounted(name, true)}
            />
          ) : (
            <Ask
              label={`Mark ${name} Counted`}
              name={`Mark ${name} Counted`}
              act={() => markCounted(name, true)}
              undo={() => markCounted(name, false)}
            />
          )}
        </div>
      ) : null}
      {editor ? (
        <div className="grid gap-2">
          <h3 className="text-ui font-medium">Availability window</h3>
          <p className="text-caption text-ink-secondary">{page.Facts.Window}. Admin&apos;s override of its Volunteer&apos;s window.</p>
          <AvailabilityForm mac={name} editor={editor} save={(body) => changeWindow(name, page.Facts.DeviceID, body)} />
        </div>
      ) : null}
    </section>
  );
}
