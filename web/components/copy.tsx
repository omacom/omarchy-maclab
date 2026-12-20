"use client";

import { Check, Copy as CopyIcon } from "lucide-react";
import { useState } from "react";

// A value set in mono with a button that copies it, said to a screen reader too.
export function Copy({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <code className="truncate font-mono text-id">{text}</code>
      <button
        type="button"
        aria-label={`Copy ${what}`}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-accent hover:text-ink-primary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? <Check aria-hidden="true" className="text-result-passed" /> : <CopyIcon aria-hidden="true" />}
      </button>
      <span role="status" className="sr-only">
        {copied ? "Copied" : ""}
      </span>
    </span>
  );
}
