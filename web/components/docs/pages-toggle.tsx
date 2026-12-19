"use client";

import { Menu } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

// Below the desktop width the list of pages folds away behind a button, so
// the article comes first. At the desktop width it is always shown.
export function PagesToggle({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="_pages"
        onClick={() => setOpen(!open)}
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
