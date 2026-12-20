// Who is signed in, as labd knows them: their handle and their role, for the
// Lab header. A session labd says has ended, or a Blocked person's, is
// deleted here, which signs the browser out.

import { callLabd } from "@/lib/labd/client";
import { sessionStore } from "@/lib/labd/sessions";
import { viewerOf } from "./session";

// null for nobody; an empty person when labd could not say who.
export type SignedIn = { handle?: string; role?: string } | null;

export async function whoIsSignedIn(headers: Headers): Promise<SignedIn> {
  const viewer = await viewerOf(headers);
  if (!viewer.signedIn) return null;
  const me = await callLabd(viewer, "GET /api/me", {}, headers);
  if (me.ok) return me.data.person ? { handle: me.data.person.handle, role: me.data.role } : null;
  if (me.refusal.kind === "session ended" || me.refusal.kind === "blocked") {
    await sessionStore().deleteSession(viewer.session);
    return null;
  }
  return {};
}
