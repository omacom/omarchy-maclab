import type * as React from "react";
import { cn } from "@/lib/utils";

// A keycap: the one control with 3 px corners.
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center gap-1 rounded-sm border border-input px-1",
        "font-mono text-axis text-ink-secondary",
        className,
      )}
      {...props}
    />
  );
}

export { Kbd };
