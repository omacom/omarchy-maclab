import Link from "@/components/link";
import type { Tone } from "@/lib/jobs/job";
import { macColour } from "@/lib/mac-colour";
import { cn } from "@/lib/utils";

// A tone's dot and words: a colour never stands for a state without them.
const dot: Record<Tone, string> = {
  live: "bg-status-running",
  ok: "bg-result-passed",
  warn: "bg-result-partial",
  bad: "bg-result-failed",
  dim: "border border-ink-quiet",
};

const words: Record<Tone, string> = {
  live: "text-ink-primary",
  ok: "text-result-passed",
  warn: "text-result-partial",
  bad: "text-result-failed",
  dim: "text-muted-foreground",
};

export function State({ tone, children, className }: { tone: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-caption", className)}>
      <span aria-hidden="true" className={cn("size-(--dot-size) shrink-0 rounded-full", dot[tone])} />
      <span className={words[tone]}>{children}</span>
    </span>
  );
}

export function toneText(tone: Tone) {
  return words[tone];
}

// A Mac by its name, with its colour.
export function Mac({ name, link = true }: { name: string; link?: boolean }) {
  const colour = macColour(name);
  const inner = (
    <>
      <span aria-hidden="true" className={cn("h-0.5 w-3 shrink-0", colour.bg)} />
      <span className="font-mono text-id">{name}</span>
    </>
  );
  return link ? (
    <Link href={`/macs/${encodeURIComponent(name)}`} className="inline-flex items-center gap-2 hover:text-link-hover">
      {inner}
    </Link>
  ) : (
    <span className="inline-flex items-center gap-2">{inner}</span>
  );
}

// Who asked: a handle, or the lab itself.
export function By({ handle }: { handle?: string }) {
  return handle ? <span>@{handle}</span> : <span className="text-muted-foreground">the lab</span>;
}
