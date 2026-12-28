"use client";

import { MapPin } from "lucide-react";
import { lazy, Suspense, useId, useRef, useState } from "react";
import type { Schemas } from "@/lib/labd/contract";
import type { City } from "@/lib/fleet/globe";

export type Setting = {
  name: string;
  lab: boolean;
  personal?: boolean;
  locations?: City[];
  edit: Schemas["GlobeBody"] & { otherHost?: boolean };
};

const CityPicker = lazy(() => import("./city-picker"));

export function GlobeSetting({ compact, onEdit, ...props }: Setting & { compact?: boolean; onEdit?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  const label = props.personal
    ? "My pin"
    : props.edit.city || props.edit.avatar || props.edit.otherHost
      ? "Edit sharing"
      : props.lab
        ? "Set location"
        : "Share on globe";

  return (
    <>
      <button
        type="button"
        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1 py-1 text-link hover:underline"
        aria-label={props.personal ? "My pin" : label + " for " + props.name}
        title={label}
        onClick={() => {
          onEdit?.();
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <MapPin size={16} aria-hidden />
        {!compact && label}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        onClose={() => setOpen(false)}
        className="m-auto w-[min(26rem,92vw)] rounded-xl border border-input bg-card p-5 text-left text-ui text-foreground shadow-xl backdrop:bg-black/70"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={title} className="text-section font-medium">
            Fleet globe · {props.name}
          </h2>
          <button className="cursor-pointer text-link" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </div>
        {open && (
          <Suspense fallback={<p>Loading locations…</p>}>
            <CityPicker {...props} close={() => dialog.current?.close()} />
          </Suspense>
        )}
      </dialog>
    </>
  );
}
