import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

// Every variant but the brand action is quiet: a raised fill under the
// pointer, and no fill of its own.
const quiet = [
  "transition-colors duration-(--duration-fast) ease-(--ease-ui)",
  "enabled:hover:bg-accent disabled:text-muted-foreground",
];

// A control is 32 px high with 12 px insets, and keeps the keyboard outline of
// the stylesheet. The default is the brand action, .lab-action, which brings
// its own fills: it takes no background utility.
const buttonVariants = cva(
  [
    "inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-md px-3",
    "text-ui font-medium whitespace-nowrap select-none disabled:cursor-not-allowed",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ],
  {
    variants: {
      variant: {
        default: "lab-action",
        outline: ["border border-input text-foreground", quiet],
        ghost: ["text-foreground", quiet],
        destructive: ["border border-input text-destructive", quiet],
      },
      size: {
        default: "",
        icon: "w-8 px-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  type = "button",
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants };
