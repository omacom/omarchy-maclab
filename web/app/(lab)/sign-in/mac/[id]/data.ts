import { z } from "zod";
import approveUnreachableAnswers from "@/test/fixtures/sign-in/approve-unreachable.json";
import blockedAnswers from "@/test/fixtures/sign-in/blocked.json";
import darkAnswers from "@/test/fixtures/sign-in/dark.json";
import maintainerAnswers from "@/test/fixtures/sign-in/maintainer.json";
import noLeaseAnswers from "@/test/fixtures/sign-in/no-lease.json";
import otherAccountAnswers from "@/test/fixtures/sign-in/other-account.json";
import replaceNeededAnswers from "@/test/fixtures/sign-in/replace-needed.json";
import revokedAnswers from "@/test/fixtures/sign-in/revoked.json";
import roleChangedAnswers from "@/test/fixtures/sign-in/role-changed.json";
import secondApprovalAnswers from "@/test/fixtures/sign-in/second-approval.json";
import sessionCutAnswers from "@/test/fixtures/sign-in/session-cut.json";
import sessionEndedAnswers from "@/test/fixtures/sign-in/session-ended.json";
import signedOutAnswers from "@/test/fixtures/sign-in/signed-out.json";
import silentMacAnswers from "@/test/fixtures/sign-in/silent-mac.json";
import staleAnswers from "@/test/fixtures/sign-in/stale.json";
import volunteerAnswers from "@/test/fixtures/sign-in/volunteer.json";

// The browser step of `lab sign-in <mac>`: GET /api/sign-in/mac/{id}, which
// Mac and which account the person approves for, and POST
// /api/sign-in/mac/{id}/approve, the approval, once (api/openapi.yaml;
// internal/server/lab_signin.go). labd makes every check: the page shows
// what it says. Until the web calls labd (ticket 143) the answers are read
// from fixtures, one per address; an address with none is a signed-out
// viewer's, as every viewer is until sign-in through the web (ticket 144).

// labd's answer to one call, as the web reads it: its status, its body, and
// X-Lab-Pass-Refused when labd did not take the Web pass. "unreachable" is
// no answer at all.
export type LabdAnswer = { status: number; body: unknown; refused?: string } | "unreachable";

export type PendingView =
  | { kind: "signed out" }
  | { kind: "pending"; mac: string; account: string; replace: boolean; expires: string }
  | { kind: "stale"; sentence: string }
  | { kind: "refused"; sentence: string; signIn: boolean }
  | { kind: "dark" };

// How an approval ended. "unknown" is an approval whose answer never came
// back: labd may have signed the Mac in, and `lab sign-in` has the answer.
export type ApprovalView =
  | { kind: "done"; message: string }
  | { kind: "stale"; sentence: string }
  | { kind: "refused"; sentence: string; signIn: boolean }
  | { kind: "unknown" };

const stale = "That lab sign-in address is stale or used. Run lab sign-in again.";
const unread = "The lab's answer could not be read. Run lab sign-in again.";

// PendingLabSignIn and MacSignIn, as far as the page reads them.
const pendingShape = z.object({
  mac: z.string().min(1),
  account: z.string().min(1),
  replace: z.boolean().optional(),
  expires: z.string().refine((at) => !Number.isNaN(Date.parse(at))),
});
const doneShape = z.object({ state: z.literal("done"), message: z.string().min(1) });

const sentenceOf = (body: unknown) => (typeof body === "string" ? body.trim() : "");

export function readPending(answer: LabdAnswer): PendingView {
  if (answer === "unreachable") return { kind: "dark" };
  const said = sentenceOf(answer.body);
  if (answer.status === 200) {
    const read = pendingShape.safeParse(answer.body);
    if (!read.success) return { kind: "refused", sentence: unread, signIn: false };
    const { mac, account, replace = false, expires } = read.data;
    return { kind: "pending", mac, account, replace, expires };
  }
  if (answer.refused === "session") return { kind: "refused", sentence: "Your session has ended: sign in again.", signIn: true };
  if (answer.status >= 500 && !said) return { kind: "dark" };
  if (answer.status === 404) return { kind: "stale", sentence: said || stale };
  return { kind: "refused", sentence: said || unread, signIn: false };
}

export function readApproval(answer: LabdAnswer): ApprovalView {
  if (answer === "unreachable") return { kind: "unknown" };
  const said = sentenceOf(answer.body);
  if (answer.status === 200) {
    const read = doneShape.safeParse(answer.body);
    return read.success ? { kind: "done", message: read.data.message } : { kind: "unknown" };
  }
  // labd refuses an ended session before the approval, which leaves the
  // sign-in waiting, or on its way, which ends it: back at the address after
  // signing in, the person sees which.
  if (answer.refused === "session") {
    return { kind: "refused", sentence: "Your session has ended, so nothing was signed in: sign in again.", signIn: true };
  }
  if (answer.status >= 500 && !said) return { kind: "unknown" };
  // Approved in another tab, refused there, or past its time: this page
  // cannot tell which.
  if (answer.status === 404) return { kind: "stale", sentence: said || stale };
  return { kind: "refused", sentence: said || unread, signIn: false };
}

type Fixture = { viewer?: string; read?: unknown; approve?: unknown };

const fixtures: Record<string, Fixture> = {
  "approve-unreachable": approveUnreachableAnswers,
  "blocked": blockedAnswers,
  "dark": darkAnswers,
  "maintainer": maintainerAnswers,
  "no-lease": noLeaseAnswers,
  "other-account": otherAccountAnswers,
  "replace-needed": replaceNeededAnswers,
  "revoked": revokedAnswers,
  "role-changed": roleChangedAnswers,
  "second-approval": secondApprovalAnswers,
  "session-cut": sessionCutAnswers,
  "session-ended": sessionEndedAnswers,
  "signed-out": signedOutAnswers,
  "silent-mac": silentMacAnswers,
  "stale": staleAnswers,
  "volunteer": volunteerAnswers,
};

const fixture = (id: string) => (Object.hasOwn(fixtures, id) ? fixtures[id] : undefined);

function answerOf(raw: unknown): LabdAnswer {
  if (raw && typeof raw === "object" && "status" in raw && typeof raw.status === "number") {
    const refused = "refused" in raw && typeof raw.refused === "string" ? raw.refused : undefined;
    return { status: raw.status, body: "body" in raw ? raw.body : "", refused };
  }
  return "unreachable";
}

export async function load(id: string): Promise<PendingView> {
  const f = fixture(id);
  if (!f?.read || f.viewer === "signed out") return { kind: "signed out" };
  return readPending(answerOf(f.read));
}

export async function approve(id: string): Promise<ApprovalView> {
  const f = fixture(id);
  return readApproval(f?.approve ? answerOf(f.approve) : { status: 404, body: stale });
}
