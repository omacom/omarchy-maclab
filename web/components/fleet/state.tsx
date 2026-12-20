import { stateLook } from "@/lib/fleet/state";
import { cn } from "@/lib/utils";

// A Mac's state: a 6 px dot in its colour before its word, or quiet text.
export function FleetState({ words, cls, className }: { words: string; cls?: string; className?: string }) {
  const look = stateLook(words, cls);
  return (
    <span className={cn("inline-flex items-center gap-2 text-caption", className)}>
      {look.dot ? <span aria-hidden="true" className={cn("size-(--dot-size) shrink-0 rounded-full", look.dot)} /> : null}
      <span className={look.quiet ? "text-muted-foreground" : "text-ink-body"}>{look.words}</span>
    </span>
  );
}
