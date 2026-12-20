import type { TermsView } from "@/app/(lab)/terms/data";
import { DarkNotice } from "@/components/dark/dark-notice";
import { CopyButton } from "@/components/docs/copy-button";
import { RefreshWhileVisible } from "@/components/live/refresh";
import { Refused } from "@/components/live/refused";
import { Card } from "@/components/ui/card";

// The terms, for anyone: labd's text as it is, its date and the sha256 a
// Volunteer's acceptance records.
export function TermsShown({ view }: { view: TermsView }) {
  return (
    <>
      <h1 className="text-page-title">Terms</h1>
      {view.kind === "dark" ? (
        <DarkNotice />
      ) : view.kind === "refused" ? (
        <Refused sentence={view.sentence} />
      ) : (
        <>
          <Card>
            <pre data-terms="" className="font-sans text-article whitespace-pre-wrap text-ink-body">
              {view.terms.body}
            </pre>
          </Card>
          <p className="text-caption text-muted-foreground [&>button]:align-middle">
            Dated <time dateTime={view.terms.date}>{view.terms.date}</time>. sha256 of this text:{" "}
            <code data-sha256="" className="font-mono text-id break-all text-ink-secondary">
              {view.terms.sha256}
            </code>{" "}
            <CopyButton text={view.terms.sha256} label="Copy the sha256 of this text" />
          </p>
        </>
      )}
      {view.kind !== "dark" && <RefreshWhileVisible />}
    </>
  );
}
