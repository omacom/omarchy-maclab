"use client";

import { useRouter } from "next/navigation";
import type * as React from "react";
import { Button } from "@/components/ui/button";
import { jobKinds } from "@/lib/jobs/job";
import { type Filters, query, readFilters, sorts, stateFilters } from "@/lib/jobs/list";
import { withBase } from "@/lib/base-path";

const select =
  "h-8 rounded-md border border-input bg-card px-2 text-ui text-foreground focus-visible:outline-2 focus-visible:outline-focus-ring";

function Pick({
  label,
  name,
  value,
  options,
}: {
  label: string;
  name: string;
  value: string;
  options: [string, string][];
}) {
  return (
    <label className="grid gap-1 text-caption text-ink-secondary">
      {label}
      <select
        name={name}
        defaultValue={value}
        className={select}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        {options.map(([v, words]) => (
          <option key={v} value={v}>
            {words}
          </option>
        ))}
      </select>
    </label>
  );
}

// The list's filters as a form that asks for the address it describes, so
// that a filter is kept in the address and works without script too. With
// script, the address leaves out what is not filtered.
export function JobFilters({ filters, macs, people }: { filters: Filters; macs: string[]; people: string[] }) {
  const router = useRouter();
  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const asked = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    router.push(`/jobs${query(readFilters(asked))}`);
  }
  const keep = (list: string[], v: string) => (v && !list.includes(v) ? [...list, v] : list);
  return (
    <form method="get" action={withBase("/jobs")} onSubmit={onSubmit} className="flex flex-wrap items-end gap-3" aria-label="Filter jobs">
      <Pick
        label="Mac"
        name="mac"
        value={filters.mac}
        options={[["", "Every Mac"], ...keep(macs, filters.mac).map((m): [string, string] => [m, m])]}
      />
      <Pick
        label="State"
        name="state"
        value={filters.state}
        options={[
          ["", "Every state"],
          ...stateFilters.map((s): [string, string] => [s, s === "running" ? "Not done" : s]),
        ]}
      />
      <Pick
        label="Kind"
        name="kind"
        value={filters.kind}
        options={[["", "Every kind"], ...Object.entries(jobKinds)]}
      />
      <Pick
        label="Asked by"
        name="by"
        value={filters.by}
        options={[
          ["", "Anyone"],
          ["lab", "The lab"],
          ...keep(people, filters.by)
            .filter((p) => p !== "lab")
            .map((p): [string, string] => [p, `@${p}`]),
        ]}
      />
      <Pick label="Sort" name="sort" value={filters.sort} options={Object.entries(sorts)} />
      <noscript>
        <Button type="submit" variant="outline">
          Show
        </Button>
      </noscript>
    </form>
  );
}
