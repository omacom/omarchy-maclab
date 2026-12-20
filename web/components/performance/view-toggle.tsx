"use client";

import { cn } from "@/lib/utils";

// Chart or Table: every chart has a table of the figures it draws.
export function ViewToggle({ table, onChange, label }: { table: boolean; onChange: (table: boolean) => void; label: string }) {
  const item = (on: boolean) =>
    cn(
      "h-8 px-3 text-caption transition-colors duration-(--duration-fast)",
      on ? "bg-surface-selected font-medium text-ink-primary" : "text-ink-secondary hover:bg-accent",
    );
  return (
    <div role="group" aria-label={`${label}: show as`} className="inline-flex overflow-hidden rounded-md border border-input">
      <button type="button" aria-pressed={!table} className={item(!table)} onClick={() => onChange(false)}>
        Chart
      </button>
      <button type="button" aria-pressed={table} className={cn(item(table), "border-l border-input")} onClick={() => onChange(true)}>
        Table
      </button>
    </div>
  );
}
