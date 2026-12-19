import type * as React from "react";
import { cn } from "@/lib/utils";

// A panel: .lab-panel gives it its fill, hairline, corners and its one layer
// of padding. A tinted panel sets --panel-bg, as in
// className="[--panel-bg:var(--panel-latency)]".
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card" className={cn("lab-panel text-card-foreground", className)} {...props} />;
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-header" className={cn("grid gap-1", className)} {...props} />;
}

function CardTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 data-slot="card-title" className={cn("text-panel font-medium", className)} {...props} />;
}

function CardDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p data-slot="card-description" className={cn("text-caption text-muted-foreground", className)} {...props} />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-content" className={cn("mt-4", className)} {...props} />;
}

export { Card, CardHeader, CardTitle, CardDescription, CardContent };
