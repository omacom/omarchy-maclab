import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

// A static aside: an icon, a title and a body. It says what it is in its
// title; the tint and the icon only repeat it.
const alertVariants = cva(
  [
    "grid grid-cols-[auto_1fr] content-start items-start gap-x-2 gap-y-1",
    "rounded-md border p-3 text-ui [&>svg]:mt-0.5",
  ],
  {
    variants: {
      variant: {
        note: "border-rule-note bg-panel-note [&>svg]:text-note",
        warning: "border-rule-warning bg-panel-warning [&>svg]:text-warning",
      },
    },
    defaultVariants: {
      variant: "note",
    },
  },
);

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return <div data-slot="alert" role="note" className={cn(alertVariants({ variant }), className)} {...props} />;
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="alert-title" className={cn("col-start-2 font-medium text-foreground", className)} {...props} />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="alert-description" className={cn("col-start-2 text-ink-body", className)} {...props} />
  );
}

export { Alert, AlertTitle, AlertDescription };
