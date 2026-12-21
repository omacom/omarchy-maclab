// What the web does with labd's refusals, decided here once for every page
// and every write:
//
//   labd says                                 a page                 a write (server action)
//   X-Lab-Pass-Refused: session (401)         signs the browser out, then the sign-in page
//   X-Lab-Pass-Refused: blocked (403)         labd's sentence        labd's sentence
//   X-Lab-Pass-Refused: pass (401)            labd's sentence        labd's sentence
//   401 or 403, to a signed-out viewer        the sign-in page       the sign-in page
//   401 or 403, to a signed-in person         not found              labd's sentence
//   404                                       not found              labd's sentence
//   409, 429, 503 and any other refusal       labd's sentence        labd's sentence
//   no answer, or a 5xx with nothing said     "labd is not answering"
//
// A page refused for a signed-in person is "not found", as labd's own pages
// answer a page a person may not see; a write says why it was refused, as a
// refusal for lack of a Lease says how to take one.

import { notFound, redirect } from "next/navigation";
import { type Called, type Refusal, unreachable } from "./client";
import { sessionStore } from "./sessions";
import { signInPage, type Viewer } from "./viewer";

// labd says the viewer's session has ended: the web deletes it, which signs
// the browser out, and asks the person to sign in again.
async function sessionEnded(viewer: Viewer, back: string): Promise<never> {
  if (viewer.signedIn) await sessionStore().deleteSession(viewer.session);
  redirect(signInPage(back));
}

export function sentenceOf(refusal: Refusal): string {
  switch (refusal.kind) {
    case "unreachable":
      return unreachable;
    case "session ended":
      return "Your session has ended: sign in again.";
    case "blocked":
    case "refused":
      return refusal.sentence || unreachable;
  }
}

// For a page: labd's data, or the sentence the page shows in its place. A
// refusal that leads elsewhere (the sign-in page, not found) goes there.
export async function forPage<T>(
  called: Called<T>,
  viewer: Viewer,
  back: string,
): Promise<{ data: T } | { sentence: string }> {
  if (called.ok) return { data: called.data };
  const r = called.refusal;
  if (r.kind === "session ended") await sessionEnded(viewer, back);
  if (r.kind === "refused" && !r.passRefused) {
    if (r.status === 401 || r.status === 403) {
      if (!viewer.signedIn) redirect(signInPage(back));
      notFound();
    }
    if (r.status === 404) notFound();
  }
  return { sentence: sentenceOf(r) };
}

// For a write: labd's data, or the sentence that says why it was not done.
export async function forWrite<T>(
  called: Called<T>,
  viewer: Viewer,
  back: string,
): Promise<{ ok: true; data: T } | { ok: false; sentence: string }> {
  if (called.ok) return { ok: true, data: called.data };
  const r = called.refusal;
  if (r.kind === "session ended") await sessionEnded(viewer, back);
  if (r.kind === "refused" && !r.passRefused && (r.status === 401 || r.status === 403) && !viewer.signedIn) {
    redirect(signInPage(back));
  }
  return { ok: false, sentence: sentenceOf(r) };
}
