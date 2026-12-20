import type { ApprovalView, PendingView } from "@/app/(lab)/sign-in/mac/[id]/data";
import { DarkNotice } from "@/components/dark/dark-notice";
import { Refused } from "@/components/live/refused";
import { Approval } from "@/components/sign-in/approval";
import { SignInLink } from "@/components/sign-in/sign-in-link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// The browser step of `lab sign-in <mac>`: the person signs in if they are
// not, sees which Mac and which account, and approves once. labd decides
// whether they may; the page shows what it said.
export function SignInPage({ view, approve, back }: { view: PendingView; approve: () => Promise<ApprovalView>; back: string }) {
  return (
    <>
      <h1 className="text-page-title">Lab sign-in</h1>
      {view.kind === "signed out" ? (
        <Card>
          <CardHeader>
            <CardTitle>Sign in to approve</CardTitle>
            <CardDescription>
              Sign in with the GitHub account you ran lab sign-in with. The lab then shows which Mac it signs in, and
              nothing is signed in until you approve.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SignInLink back={back}>Sign in with GitHub</SignInLink>
          </CardContent>
        </Card>
      ) : view.kind === "pending" ? (
        <Approval pending={view} approve={approve} back={back} />
      ) : view.kind === "dark" ? (
        <DarkNotice />
      ) : view.kind === "stale" ? (
        <Refused title="This address is no use any more" sentence={view.sentence} />
      ) : (
        <Refused title="This lab sign-in can't be approved here" sentence={view.sentence}>
          {view.signIn && <SignInLink back={back}>Sign in again</SignInLink>}
        </Refused>
      )}
    </>
  );
}
