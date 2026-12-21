"use client";

import type * as React from "react";

// KeyRows lets a table be read from the keyboard: the arrow keys, Home and
// End move between its rows' first links, as Tab moves through a row.
export function KeyRows({ children, className }: { children: React.ReactNode; className?: string }) {
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (e.defaultPrevented || target.closest("input, select, textarea, [contenteditable], details")) return;
    const row = target.closest("tbody tr");
    if (!row || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const rows = Array.from(row.parentElement!.children);
    const at = rows.indexOf(row);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key]!;
    const link = rows[to]?.querySelector<HTMLElement>("a, button");
    if (link) {
      e.preventDefault();
      link.focus();
    }
  }
  return (
    // The keys reach the table through its links, which are focusable.
    <div ref={el => { if (el) el.dataset.keysReady = ""; }} className={className} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}
