// Why a sign-in made no session, kept a few minutes for the sign-in page to
// show. The page is sent only a random name of the sentence, never the
// sentence, so that no address can make the lab's sign-in page say anything
// labd did not.

import { randomBytes } from "node:crypto";

const kept = 5 * 60_000;
const most = 1000;

type Note = { sentence: string; until: number };

const slot = globalThis as { labWebRefusals?: Map<string, Note> };
const notes = () => (slot.labWebRefusals ??= new Map());

export function noteRefusal(sentence: string, now = Date.now()): string {
  const all = notes();
  for (const [name, note] of all) if (note.until <= now || all.size >= most) all.delete(name);
  const name = randomBytes(16).toString("base64url");
  all.set(name, { sentence, until: now + kept });
  return name;
}

// The sentence named, while it is kept.
export function readRefusal(name: string | undefined, now = Date.now()): string | undefined {
  const note = name ? notes().get(name) : undefined;
  return note && note.until > now ? note.sentence : undefined;
}
