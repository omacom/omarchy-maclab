"use client";

import type { ReactNode } from "react";
import { useLive, useLiveState } from "@/lib/live";

export function StatusMain({ children }: { children: ReactNode }) {
  useLive(["status"]);
  return (
    <main data-live={useLiveState()} className="mx-auto grid max-w-3xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      {children}
    </main>
  );
}
