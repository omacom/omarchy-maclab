// The one check of a write's origin, in front of every route of the web
// (proxy.ts): a request that may change something is taken only from a page
// of the Lab address. That is its Origin, or, where a browser sends none,
// Sec-Fetch-Site same-origin. Under `pnpm dev` it is also the dev server's own
// address on this machine. Next's own check of server actions stays on
// behind it, and Better Auth checks its own routes.

import { labAddress } from "./docs/address";

const labOrigin = new URL(labAddress).origin;

const reads = new Set(["GET", "HEAD", "OPTIONS"]);

// Whether origin is the dev server's own page, opened on this machine. Never so
// in a built web.
function ownInDevelopment(origin: string, host: string | null): boolean {
  if (process.env.NODE_ENV !== "development" || host === null) return false;
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) && origin === `http://${host}`;
}

// Whether a request of this method, with these headers, may go on.
export function originAllows(method: string, headers: Headers): boolean {
  if (reads.has(method.toUpperCase())) return true;
  const origin = headers.get("origin");
  if (origin !== null && origin !== "null") {
    return origin === labOrigin || ownInDevelopment(origin, headers.get("host"));
  }
  return headers.get("sec-fetch-site") === "same-origin";
}

export const refusedWrite = "Refused: a write to the lab comes only from a page of the Lab address.";
