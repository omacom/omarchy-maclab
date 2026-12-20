// What the web does with labd's refusals, decided here once for every page
// and every write:
//
//   labd says                                 a page                 a write (server action)
//   X-Lab-Pass-Refused: session (401)         signs the browser out  signs the browser out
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
import { signInPage, type Viewer } from "./viewer";

// Where the browser goes when labd says its session has ended. Sign-in
// through the web (ticket 144) deletes the session there before it asks the
// person to sign in again; until then the web makes no session to delete.
const sessionEnded = () => signInPage();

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
export function forPage<T>(called: Called<T>, viewer: Viewer, back: string): { data: T } | { sentence: string } {
  if (called.ok) return { data: called.data };
  const r = called.refusal;
  if (r.kind === "session ended") redirect(sessionEnded());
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
export function forWrite<T>(called: Called<T>, viewer: Viewer, back: string): { ok: true; data: T } | { ok: false; sentence: string } {
  if (called.ok) return { ok: true, data: called.data };
  const r = called.refusal;
  if (r.kind === "session ended") redirect(sessionEnded());
  if (r.kind === "refused" && !r.passRefused && (r.status === 401 || r.status === 403) && !viewer.signedIn) {
    redirect(signInPage(back));
  }
  return { ok: false, sentence: sentenceOf(r) };
}
