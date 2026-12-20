"use client";

import { useRouter } from "next/navigation";
import type * as React from "react";
import { Button } from "@/components/ui/button";
import { askQuery, readAsk } from "@/lib/performance/ask";
import type { PerfPickerView } from "@/lib/performance/types";
import { withBase } from "@/lib/base-path";

const select =
  "h-8 rounded-md border border-input bg-card px-2 text-ui text-foreground focus-visible:outline-2 focus-visible:outline-focus-ring";

// The set and Release pickers and "Show Volunteer Macs", as labd offers
// them, kept in the address. A form that asks for the address it describes,
// with or without script.
export function PerfPickers({ picker, path, keep = {} }: { picker: PerfPickerView; path: string; keep?: Record<string, string> }) {
  const router = useRouter();
  const set = picker.Sets?.find((o) => o.Selected)?.Value ?? "";
  const release = picker.Releases?.find((o) => o.Selected)?.Value ?? "";
  const current = picker.Sets?.[0]?.Value;

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const asked = readAsk({ ...keep, ...(Object.fromEntries(form) as Record<string, string>), volunteers: form.getAll("volunteers").at(-1) as string });
    // A set's own Releases are not the ones of the set it leaves.
    if (asked.set !== set) asked.release = "";
    if (asked.set === current) asked.set = "";
    router.push(`${path}${askQuery(asked)}`);
  }
  const submit = (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => e.currentTarget.form?.requestSubmit();

  return (
    <form method="get" action={withBase(path)} onSubmit={onSubmit} className="flex flex-wrap items-end gap-3" aria-label="What to show">
      {Object.entries(keep).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <label className="grid gap-1 text-caption text-ink-secondary">
        Benchmark set
        <select name="set" defaultValue={set} className={select} onChange={submit}>
          {(picker.Sets ?? []).map((o) => (
            <option key={o.Value} value={o.Value}>
              {o.Label}
            </option>
          ))}
        </select>
      </label>
      {picker.Releases?.length ? (
        <label className="grid gap-1 text-caption text-ink-secondary">
          Release
          <select name="release" defaultValue={release} className={select} onChange={submit}>
            {picker.Releases.map((o) => (
              <option key={o.Value} value={o.Value}>
                {o.Label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <input type="hidden" name="volunteers" value="false" />
      <label className="inline-flex h-8 items-center gap-2 text-ui text-ink-body">
        <input
          type="checkbox"
          name="volunteers"
          value="true"
          defaultChecked={picker.Volunteers}
          onChange={submit}
          className="size-4 accent-brand"
        />
        Show Volunteer Macs
      </label>
      <noscript>
        <Button type="submit" variant="outline">
          Show
        </Button>
      </noscript>
    </form>
  );
}
