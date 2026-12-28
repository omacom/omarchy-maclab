"use client";

import { Ellipsis } from "lucide-react";
import { Attendance } from "./attendance";
import Link from "@/components/link";
import { useRef } from "react";
import { cancelJob } from "@/app/(lab)/jobs/[id]/actions";
import type { MacRow } from "@/lib/fleet/types";
import { Ask } from "./ask";
import { LeaseControls } from "./lease";
import { HardReset } from "./live-screen";

// A row's ⋯ menu, as labd offers it to the viewer (MacRow, its menu): its
// page, the Lease's buttons or why it takes none, Hard reset and "Cancel its
// job" for who may. Escape closes it and gives the keyboard back to it.
export function RowMenu({ row, card }: { row: MacRow; card: boolean }) {
  const box = useRef<HTMLDetailsElement>(null);
  const name = row.name;
  const m = row.menu;
  return (
    <details
      ref={box}
      className="relative"
      onToggle={({ currentTarget }) => {
        if (currentTarget.open) currentTarget.scrollIntoView?.({ inline: "nearest", block: "nearest" });
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented && box.current?.open) {
          box.current.open = false;
          box.current.querySelector("summary")?.focus();
        }
      }}
    >
      <summary
        aria-label={`What to do with ${name}`}
        className="grid size-8 cursor-pointer list-none place-items-center rounded-md hover:bg-accent [&::-webkit-details-marker]:hidden"
      >
        <Ellipsis aria-hidden="true" className="size-4" />
      </summary>
      <div className="absolute right-0 z-20 mt-1 grid w-80 max-w-[calc(100vw-4rem)] max-sm:static gap-3 rounded-md border bg-popover p-3 text-left whitespace-normal shadow-popover">
        <Link href={`/macs/${encodeURIComponent(name)}`} className="text-link hover:text-link-hover">
          Open {name}&apos;s page
        </Link>
        <div className="flex gap-3 text-link">
          <Link href={`/macs/${name}?tab=live`}>Live</Link>
          <Link href={`/macs/${name}?tab=records`}>Records</Link>
        </div>
        <Attendance hands={row.hands_job} publish={row.publish_compare} mac={name} until={row.at_mac} />
        {card ? null : <LeaseControls row={row} hours={row.hours} endOthers={row.acts?.end_lease} compact />}
        {m.reset ? <HardReset name={name} sentence={m.reset_sentence} why={m.reset_why} /> : null}
        {m.cancel_job ? (
          <Ask
            label="Cancel job"
            name={`Cancel job ${m.cancel_job} on ${name}`}
            sentence={m.cancel_sentence}
            go={`Cancel job ${m.cancel_job}`}
            risky
            act={async () => {
              const r = await cancelJob(m.cancel_job);
              return r.done ? { done: true, said: `Job ${m.cancel_job} is canceled.` } : { done: false, said: r.sentence };
            }}
          />
        ) : null}
      </div>
    </details>
  );
}
