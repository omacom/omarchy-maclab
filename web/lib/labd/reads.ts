import type { PassHolder } from "./pass";

// The poll and the routes can be in different bundles of the same process.
// Short reads and downloads do not count towards the stream limits.
const slot = globalThis as {
  labWebEnding?: Set<(holder: PassHolder) => boolean>;
  labWebReads?: Map<AbortController, PassHolder>;
  labWebStreams?: Map<AbortController, PassHolder>;
  labWebUnconfirmed?: Set<string>;
};
const ending = (slot.labWebEnding ??= new Set<(holder: PassHolder) => boolean>());
const reads = (slot.labWebReads ??= new Map<AbortController, PassHolder>());
export const streams = (slot.labWebStreams ??= new Map<AbortController, PassHolder>());
export const unconfirmed = (slot.labWebUnconfirmed ??= new Set<string>());

export function followRead(holder: PassHolder, stop: AbortController, open = reads) {
  // /live checks the store again before releasing its first byte.
  if (open === reads && unconfirmed.has(holder.session)) return;
  for (const matches of ending) if (matches(holder)) return;
  open.set(stop, holder);
  return () => { open.delete(stop); };
}

// Refuse new openings until deletion commits.
export async function endingSessions<T>(matches: (holder: PassHolder) => boolean, work: () => Promise<T>) {
  ending.add(matches);
  try {
    for (const open of [streams, reads]) {
      for (const [stop, holder] of open) if (matches(holder)) stop.abort();
    }
    return await work();
  } finally {
    ending.delete(matches);
  }
}
