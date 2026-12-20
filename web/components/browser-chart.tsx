"use client";

import type * as React from "react";
import { useSyncExternalStore } from "react";
import { ChartContainer } from "@/components/ui/chart";
import { cn } from "@/lib/utils";

const never = () => () => {};

// drawn is false while the server renders and the page hydrates, then true.
export const useDrawn = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

// BrowserChart is shadcn's ChartContainer, drawn in the browser only.
// Recharts sizes and places its chart with style attributes, which the
// production policy refuses in a served page (lib/csp.ts): the browser drops
// them and reports a violation. Drawn once the page runs, its styles are set
// through the DOM, which the policy lets through. Until then the box it will
// fill stands in its place, the same size, with the same name.
export function BrowserChart({ className, children, ...props }: React.ComponentProps<typeof ChartContainer>) {
  const drawn = useDrawn();
  if (!drawn) {
    const { role, "aria-label": label, id } = props;
    return <div id={id} role={role} aria-label={label} data-slot="chart" className={cn("flex aspect-video justify-center", className)} />;
  }
  return (
    <ChartContainer className={className} {...props}>
      {children}
    </ChartContainer>
  );
}
