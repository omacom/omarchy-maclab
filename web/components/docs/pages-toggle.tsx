"use client";

import { Menu } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

// Below the desktop width the list of pages folds away behind a button, so
// the article comes first. At the desktop width it is always shown, and
// without script it is never folded.
export function PagesToggle({ children }: { children: React.ReactNode }) {
  // False in the page the server sends, true once the page runs script.
  const script = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [opened, setOpened] = useState(false);
  const open = !script || opened;
  return (
    <>
      <button
        hidden={!script}
        type="button"
        aria-expanded={open}
        aria-controls="_pages"
        onClick={() => setOpened(!opened)}
        className="flex h-8 items-center gap-2 px-(--shell-gutter) text-ui font-medium lg:hidden"
      >
        <Menu aria-hidden="true" />
        Docs pages
      </button>
      <div id="_pages" className={cn("lg:block", open ? "block" : "hidden")}>
        {children}
      </div>
    </>
  );
}
