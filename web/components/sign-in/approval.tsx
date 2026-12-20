"use client";

import { CircleCheck, TriangleAlert } from "lucide-react";
import { useActionState } from "react";
import type { ApprovalView, PendingView } from "@/app/(lab)/sign-in/mac/[id]/data";
import { SignInLink } from "@/components/sign-in/sign-in-link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export type Pending = Extract<PendingView, { kind: "pending" }>;

// When the sign-in stops waiting, in Brisbane's time as the lab gives times.
const until = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Brisbane",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// What --replace changes, said before the person approves.
function handle({ mac, account, replace }: Pending) {
  return replace
    ? `--replace: if ${mac}'s handle is another account's, @${account} becomes its handle.`
    : `Kept: if ${mac}'s handle is another account's, nothing is signed in. lab sign-in ${mac} --replace takes it.`;
}

// Which Mac, which account and whether --replace was asked, and the one
// Approve. Pressed, it asks labd once and shows what labd answered in its
// place, with no second try.
export function Approval({
  pending,
  approve,
  back,
}: {
  pending: Pending;
  approve: () => Promise<ApprovalView>;
  // This address, for a sign-in again to come back to.
  back: string;
}) {
  const [ended, approveOnce, approving] = useActionState<ApprovalView | null>(async (was) => {
    if (was) return was;
    try {
      return await approve();
    } catch {
      return { kind: "unknown" };
    }
  }, null);

  if (ended) return <ApprovalEnded mac={pending.mac} ended={ended} back={back} />;

  const facts = [
    ["Mac", pending.mac, "font-mono text-id"],
    ["Account", `@${pending.account}`, "font-mono text-id"],
    ["Handle", handle(pending), ""],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="wrap-anywhere">
          Sign {pending.mac} in as @{pending.account}
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          The Mac signs the lab&apos;s challenge with the Machine key of its desktop user, and the lab signs that key in
          as @{pending.account}. Waits until {until.format(new Date(pending.expires))} Brisbane time.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="grid gap-x-6 text-ui sm:grid-cols-[max-content_1fr]">
          {facts.map(([term, value, look]) => (
            <div key={term} className="grid border-t border-rule-grid py-2 sm:col-span-2 sm:grid-cols-subgrid">
              <dt className="text-ink-secondary">{term}</dt>
              <dd className={`min-w-0 wrap-anywhere ${look || "text-ink-body"}`}>{value}</dd>
            </div>
          ))}
        </dl>
        <form action={approveOnce} className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={approving}>
            {approving ? "Approving…" : "Approve"}
          </Button>
          <p className="text-caption text-muted-foreground">
            Not yours? Close this tab: nothing is signed in until you approve.
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

// How the approval ended, in place of the button.
export function ApprovalEnded({ mac, ended, back }: { mac: string; ended: ApprovalView; back: string }) {
  if (ended.kind === "done") {
    return (
      <Alert variant="note" role="status">
        <CircleCheck aria-hidden="true" />
        <AlertTitle>Signed in</AlertTitle>
        <AlertDescription>{ended.message}</AlertDescription>
        <AlertDescription className="text-ink-secondary">You can close this tab: lab sign-in has the answer too.</AlertDescription>
      </Alert>
    );
  }
  const [title, said] =
    ended.kind === "unknown"
      ? ["No answer from the lab", `The lab could not be reached, so this page cannot tell whether ${mac} was signed in. lab sign-in has the answer.`]
      : ended.kind === "stale"
        ? ["This address is no use any more", `${ended.sentence} If it was approved in another tab, lab sign-in has the answer.`]
        : [`${mac} was not signed in`, ended.sentence];
  return (
    <Alert variant="warning" role="alert">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{said}</AlertDescription>
      {ended.kind === "refused" && ended.signIn && (
        <AlertDescription className="mt-2">
          <SignInLink back={back}>Sign in again</SignInLink>
        </AlertDescription>
      )}
    </Alert>
  );
}
