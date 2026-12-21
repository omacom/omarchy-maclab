import { signInOn } from "@/lib/auth/settings";
import { callLabd } from "@/lib/labd/client";
import { signedOut, type Viewer } from "@/lib/labd/viewer";

export const personalPages = ["/people", "/me", "/my-macs", "/lend", "/terms", "/sign-in/mac"];

// The opened row and People have a loading boundary. Ask as the same
// viewer before sending a status. A signed-out caller goes to sign-in,
// and the Mac approval explains a stale address or a different account.
export async function missingPerson(query: URLSearchParams, from: Headers, viewer?: Viewer) {
  const who = viewer ?? (signInOn() ? await (await import("@/lib/auth/session")).viewerOf(from) : signedOut);
  if (!who.signedIn) return false;
  const id = query.get("open");
  const answer = id
    ? await callLabd(who, "GET /api/people/{id}", { params: { id } }, from)
    : await callLabd(who, "GET /api/people", {}, from);
  return (
    !answer.ok &&
    answer.refusal.kind === "refused" &&
    !answer.refusal.passRefused &&
    (answer.refusal.status === 403 || answer.refusal.status === 404)
  );
}
