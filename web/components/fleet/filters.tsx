"use client";

import { useRouter } from "next/navigation";
import type * as React from "react";
import { query, readView, type View } from "@/lib/fleet/list";

const select =
  "h-8 rounded-md border border-input bg-card px-2 text-ui text-foreground focus-visible:outline-2 focus-visible:outline-focus-ring";

// Fleet's filters as a form that asks for the address it describes, so that
// a filter is kept in the address and works without script too.
export function FleetFilters({ view, states, leased }: { view: View; states: [string, string][]; leased: boolean }) {
  const router = useRouter();
  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const asked = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    router.push(`/fleet${query(readView(asked))}`);
  }
  const submit = (e: React.ChangeEvent<HTMLSelectElement>) => e.currentTarget.form?.requestSubmit();
  const keep = view.state && !states.some(([s]) => s === view.state) ? [...states, [view.state, view.state] as [string, string]] : states;
  return (
    <form method="get" action={"/fleet"} onSubmit={onSubmit} className="flex flex-wrap items-end gap-3" aria-label="Filter Macs">
      {view.projection ? <input type="hidden" name="view" value={view.projection} /> : null}
      {view.projection && view.history ? <input type="hidden" name="history" value="1" /> : null}
      {view.sort ? <input type="hidden" name="sort" value={`${view.desc ? "-" : ""}${view.sort}`} /> : null}
      {view.mac ? <input type="hidden" name="mac" value={view.mac} /> : null}
      <label className="grid gap-1 text-caption text-ink-secondary">
        State
        <select name="state" defaultValue={view.state} className={select} onChange={submit}>
          <option value="">All states</option>
          {keep.map(([s, words]) => (
            <option key={s} value={s}>
              {words}
            </option>
          ))}
        </select>
      </label>
      {leased ? (
        <label className="grid gap-1 text-caption text-ink-secondary">
          Show
          <select name="show" defaultValue={view.show} className={select} onChange={submit}>
            <option value="">All</option>
            <option value="mine">Mine</option>
            <option value="leased">Leased by me</option>
          </select>
        </label>
      ) : null}
      <noscript>
        <button type="submit" className="h-8 rounded-md border border-input px-3 text-ui">
          Show
        </button>
      </noscript>
    </form>
  );
}
