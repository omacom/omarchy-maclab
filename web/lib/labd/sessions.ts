// The web's sessions, as labd judges them (ADR 0007; internal/server/
// websessions.go). The web keeps its sessions in its own store; labd keeps
// none, and says when they stop counting:
//
//   - A sign-in is told to labd first, under the web's own pass. labd makes
//     or updates the person and refuses a Blocked account; its answer
//     carries the person's cuts not yet acknowledged, which are applied
//     before the new session is made.
//   - The cut list is asked for when the web starts and twice a minute.
//     Each cut deletes the account's sessions begun before its time (for a
//     forgetting, the account made before it, whole) and is then
//     acknowledged. A cut touches only what is older than it, so applying
//     one twice, or late, never touches a newer session.
//   - A person who signs out of one session: labd is told first, then the
//     session is deleted.
//   - A pass labd refuses because its session has ended: that session is
//     deleted, which signs the browser out.

import { callLabd, type Called, webItself } from "./client";
import type { PassHolder } from "./pass";
import type { Schemas } from "./contract";

// A cut as the web applies it.
export type Cut = { account: number; at: Date; erase: boolean };

// What labd's cuts need of the web's store of sessions.
export interface SessionStore {
  active(id: string): Promise<boolean>;
  // Deletes the account's sessions begun before cut.at, and with cut.erase
  // the account itself, if it was made before cut.at.
  applyCut(cut: Cut): Promise<void>;
  // Deletes one session.
  deleteSession(id: string): Promise<void>;
}

// A process with sign-in off has none: it holds no session, so there is
// nothing to delete.
const noSessions: SessionStore = {
  active: async () => false,
  applyCut: async () => {},
  deleteSession: async () => {},
};

// Kept where every part of the built app finds the same one.
const slot = globalThis as {
  labWebSessionStore?: SessionStore;
  labWebEnding?: Set<(holder: PassHolder) => boolean>;
  labWebStreams?: Map<AbortController, PassHolder>;
};

// The poll and the route can be in different bundles of the same process.
const streams = (slot.labWebStreams ??= new Map<AbortController, PassHolder>());

const ending = (slot.labWebEnding ??= new Set<(holder: PassHolder) => boolean>());

export function full(session: string) {
  if (streams.size >= 256) return true;
  let count = 0;
  for (const holder of streams.values()) {
    if (holder.session === session && ++count >= 24) return true;
  }
  return false;
}

export function followSession(holder: PassHolder, stop: AbortController) {
  for (const matches of ending) if (matches(holder)) return;
  if (full(holder.session)) return;
  streams.set(stop, holder);
  return () => { streams.delete(stop); };
}

// Refuse new openings until deletion commits. An older viewer arriving
// afterwards still has to pass the store check after labd answers.
async function endingSessions<T>(matches: (holder: PassHolder) => boolean, work: () => Promise<T>) {
  ending.add(matches);
  try {
    for (const [stop, holder] of streams) if (matches(holder)) stop.abort();
    return await work();
  } finally {
    ending.delete(matches);
  }
}

export async function checkStreams() {
  const ids = new Set(Array.from(streams.values(), (holder) => holder.session));
  await Promise.all(Array.from(ids, async (id) => {
    if (await sessionStore().active(id).catch(() => false)) return;
    for (const [stop, holder] of streams) if (holder.session === id) stop.abort();
  }));
}

// The store the web's sessions are kept in: Better Auth's, which sign-in
// sets when it starts (lib/auth/auth.ts).
export function setSessionStore(s: SessionStore) {
  slot.labWebSessionStore = {
    active: (id) => s.active(id),
    applyCut: (cut) => endingSessions(
      (p) => p.account === cut.account && p.sessionBegan < cut.at,
      () => s.applyCut(cut),
    ),
    deleteSession: (id) => endingSessions((p) => p.session === id, () => s.deleteSession(id)),
  };
}

export function sessionStore(): SessionStore {
  return slot.labWebSessionStore ?? noSessions;
}

const cutOf = (c: Schemas["WebCut"]): Cut => ({ account: c.account, at: new Date(c.at), erase: c.erase });

// Applies each cut, oldest first, and acknowledges it once applied. A cut
// that could not be acknowledged is listed again, and applying it again
// changes nothing.
async function applyCuts(cuts: Schemas["WebCut"][] | null): Promise<void> {
  for (const c of cuts ?? []) {
    await sessionStore().applyCut(cutOf(c));
    await callLabd(webItself, "DELETE /api/web/cuts/{id}", { params: { id: String(c.id) } });
  }
}

// Asks labd for the cut list and applies it: when the web starts, and twice
// a minute.
export async function pollCuts(): Promise<Called<Schemas["WebCuts"]>> {
  const called = await callLabd(webItself, "GET /api/web/cuts", {});
  if (called.ok) await applyCuts(called.data.cuts);
  return called;
}

// A sign-in: labd is told who signed in, the person's cuts are applied, and
// only then is the session made, by make. A Blocked account, or anything
// else labd refuses, makes none.
export async function signIn<S>(
  account: number,
  handle: string,
  make: () => Promise<S>,
): Promise<{ ok: true; session: S } | { ok: false; called: Called<never> }> {
  const called = await callLabd(webItself, "POST /api/web/sign-in", { body: { account, handle } });
  if (!called.ok) return { ok: false, called };
  await applyCuts(called.data.cuts);
  return { ok: true, session: await make() };
}

// A person signs out of one of their sessions: labd is told first, so that
// no pass naming it is taken from then on, and then it is deleted, whatever
// labd said: the browser is signed out and the web makes no more passes for
// it. The answer is the caller's to read: when it is not ok, what labd still
// holds open for the session was not ended.
export async function signOut(session: string): Promise<Called<unknown>> {
  return endingSessions((p) => p.session === session, async () => {
    try {
      return await callLabd(webItself, "POST /api/web/sessions/ended", { body: { session } });
    } finally {
      await sessionStore().deleteSession(session);
    }
  });
}
