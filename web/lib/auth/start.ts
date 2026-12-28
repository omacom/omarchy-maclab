// Sign-in, started with the web: the store brought up to date, and labd's
// cuts asked for when the web starts and every half minute after. A web
// whose sign-in cannot start (the mini not set up for it yet: no secret, no
// store) serves its pages all the same, says why in its log, and tries again
// at the next poll.

import { checkStreams, pollCuts } from "@/lib/labd/sessions";
import { auth } from "./auth";

export const cutsEvery = 30_000;

const slot = globalThis as { labWebCutPoll?: ReturnType<typeof setInterval>; labWebPolling?: boolean; labWebSaid?: string };

// Says why once, not twice a minute.
function say(why: string) {
  if (slot.labWebSaid === why) return;
  slot.labWebSaid = why;
  console.error(`web: ${why}`);
}

async function poll() {
  void checkStreams();
  if (slot.labWebPolling) return;
  slot.labWebPolling = true;
  try {
    await auth();
  } catch (err) {
    say(`sign-in cannot start: ${(err as Error).message}`);
    slot.labWebPolling = false;
    return;
  }
  try {
    const called = await pollCuts();
    if (called.ok) slot.labWebSaid = undefined;
    else say(`the cuts: labd refused: ${called.refusal.kind}`);
  } catch (err) {
    say(`the cuts: ${(err as Error).message}`);
  } finally {
    slot.labWebPolling = false;
  }
}

// Starts the polls, the first at once. The web serves its pages without
// waiting for it: labd may be slow to answer.
export function startSignIn() {
  if (slot.labWebCutPoll) return;
  slot.labWebCutPoll = setInterval(poll, cutsEvery);
  slot.labWebCutPoll.unref();
  void poll();
}
