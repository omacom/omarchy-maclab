// The one check of a write's origin, in front of every route of the web
// (proxy.ts): a request that may change something is taken only from a page
// of the Lab address. That is its Origin, or, where a browser sends none,
// Sec-Fetch-Site same-origin. Next's own check of server actions stays on
// behind it, and Better Auth checks its own routes.

import { labAddress } from "./docs/address";

const labOrigin = new URL(labAddress).origin;

const reads = new Set(["GET", "HEAD", "OPTIONS"]);

// Whether a request of this method, with these headers, may go on.
export function originAllows(method: string, headers: Headers): boolean {
  if (reads.has(method.toUpperCase())) return true;
  const origin = headers.get("origin");
  if (origin !== null && origin !== "null") return origin === labOrigin;
  return headers.get("sec-fetch-site") === "same-origin";
}

export const refusedWrite = "Refused: a write to the lab comes only from a page of the Lab address.";
