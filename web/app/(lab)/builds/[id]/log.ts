import { open } from "@/components/builds/words";
import { headers } from "next/headers";
import { askLabd, type Called, refusalOf, targetOf } from "@/lib/labd/client";
import type { Viewer } from "@/lib/labd/viewer";
import type { MoreLog } from "./data";

// Offsets count bytes. Read both headers from the same response as the text.
export async function readLog(viewer: Viewer, id: string, offset?: number): Promise<Called<MoreLog>> {
  // An older labd that ignores tail must still stop at the end, never
  // interpret the opening request as a download of the whole file.
  const query = offset === undefined ? { tail: 1, offset: Number.MAX_SAFE_INTEGER } : { offset };
  const target = targetOf("GET /api/builds/{id}/log", { id }, query);
  const r = await askLabd({ viewer, method: "GET", target, from: await headers() });
  if (!r || r.status !== 200) return { ok: false, refusal: refusalOf(r) };
  const end = Number(r.headers["x-log-offset"]);
  const state = r.headers["x-build-state"];
  if (!Number.isSafeInteger(end) || typeof state !== "string") return { ok: false, refusal: { kind: "unreachable" } };
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const text = decoder.decode(r.body, { stream: open(state) });
  let next = r.body.length;
  // Only an unfinished character remains at flush. Read it again on the
  // next poll. Invalid bytes already decoded as replacements stay consumed.
  if (decoder.decode()) {
    do { next--; } while ((r.body[next] & 0xc0) === 0x80);
  }
  return { ok: true, status: r.status, data: { text, offset: end - (r.body.length - next), state } };
}
