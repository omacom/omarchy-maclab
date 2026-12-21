import { headers } from "next/headers";
import { callLabd, type Called } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import { forWrite, sentenceOf as refusalText } from "@/lib/labd/answer";
import { connected } from "@/lib/people/labd";
import { z } from "zod";
import { readFixture } from "@/lib/fixtures";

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

// This page explains a different GitHub account and a used address in labd's words.
async function fromLabd(id: string, write: boolean): Promise<LabdAnswer> {
  const viewer = await currentViewer();
  const back = "/sign-in/mac/" + encodeURIComponent(id);
  const from = await headers();
  const result: Called<unknown> = write
    ? await callLabd(viewer, "POST /api/sign-in/mac/{id}/approve", { params: { id } }, from)
    : await callLabd(viewer, "GET /api/sign-in/mac/{id}", { params: { id } }, from);
  if (result.ok) return { status: result.status, body: result.data };
  const r = result.refusal;
  if (r.kind === "unreachable") return "unreachable";
  await forWrite(result, viewer, back);
  return { status: r.kind === "refused" ? r.status : 403, body: refusalText(r) };
}

type Fixture = { read?: unknown; approve?: unknown };

const fixture = async (id: string) => (await readFixture("sign-in", id)) as Fixture | undefined;

function answerOf(raw: unknown): LabdAnswer {
  if (raw && typeof raw === "object" && "status" in raw && typeof raw.status === "number") {
    const refused = "refused" in raw && typeof raw.refused === "string" ? raw.refused : undefined;
    return { status: raw.status, body: "body" in raw ? raw.body : "", refused };
  }
  return "unreachable";
}

// What the page shows at that address, or undefined for "not found".
export async function load(id: string): Promise<PendingView | undefined> {
  if (connected()) return readPending(await fromLabd(id, false));
  const f = await fixture(id);
  if (!f) return undefined;
  return f.read === undefined ? { kind: "signed out" } : readPending(answerOf(f.read));
}

// How the approval at that address ended, or undefined for "not found":
// nothing is approved.
export async function approve(id: string): Promise<ApprovalView | undefined> {
  if (connected()) return readApproval(await fromLabd(id, true));
  const f = await fixture(id);
  if (!f) return undefined;
  return readApproval(f.approve === undefined ? { status: 404, body: stale } : answerOf(f.approve));
}
