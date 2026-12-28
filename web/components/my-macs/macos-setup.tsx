"use client";

import { useState } from "react";
import { useOnce } from "@/lib/people/use-once";
import { CopyButton } from "@/components/docs/copy-button";
import { Button } from "@/components/ui/button";
import { refused, type FormRefused } from "@/lib/forms";
import type { MacOSLine } from "./types";

// Set up macOS: the macOS runner's one-time line for this Mac, which labd
// shows once. It is held in this card alone, never fetched again: once the
// card is left or the line put away, it is gone.
export function MacOSSetUp({ mac, setUp }: { mac: string; setUp: () => Promise<MacOSLine | FormRefused> }) {
  const [line, setLine] = useOnce<MacOSLine>();
  const [refusal, setRefusal] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (line) {
    return (
      <div className="grid gap-3 rounded-md border border-rule-warning bg-panel-warning p-3 text-ui" aria-live="polite">
        <p>
          <span className="font-medium">The macOS runner&apos;s line for {mac}.</span> This is the only time the lab
          shows it: copy it now. It is good for this Mac, once, until {line.expires}.
        </p>
        <ol className="grid list-decimal gap-1 pl-5 text-article">
          <li>
            In macOS on {mac}, download <code className="font-mono text-id">lab-macos-runner-darwin-arm64.tar.gz</code>{" "}
            from the Lab release, unpack it and run <code className="font-mono text-id">sudo ./install.sh</code> in its
            folder: it checks the runner&apos;s signature before it installs anything.
          </li>
          <li>Paste this line into Terminal there:</li>
        </ol>
        <div className="flex items-center gap-2 rounded-md border bg-panel-code p-2">
          <code className="min-w-0 flex-1 font-mono text-id wrap-anywhere whitespace-pre-wrap">{line.line}</code>
          <CopyButton text={line.line} />
        </div>
        <p className="text-article">
          Then <code className="font-mono text-id">sudo lab-macos-runner setup</code> asks whether to turn FileVault off
          and whether to log you in automatically, and changes nothing without your yes. Until a boot reaches your
          desktop with nobody typing, the Mac is Attended: a macOS run waits for you at the Mac.
        </p>
        <div>
          <Button variant="outline" onClick={() => setLine(undefined)}>
            I have copied it
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Button
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setRefusal(undefined);
            try {
              const answer = await setUp();
              if (refused(answer)) setRefusal(answer.refused);
              else setLine(answer);
            } catch {
              setRefusal("The lab's web could not send that: nothing has changed.");
            } finally {
              setBusy(false);
            }
          }}
        >
          Set up macOS
        </Button>
        <span className="text-caption text-ink-secondary">
          the macOS runner&apos;s one-time line, for this Mac in macOS: the lab then takes its macOS results there
        </span>
      </div>
      {refusal ? (
        <p role="alert" className="text-caption text-destructive">
          {refusal}
        </p>
      ) : null}
    </div>
  );
}
