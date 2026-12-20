// The read relay: the one way a browser reads labd, for what a page fetches
// once it is open. It passes on a GET of a route the contract marks for it
// (x-lab-relay), as the viewer, and nothing else: no other route, no other
// method. Its answers are the viewer's alone and kept by nobody.

import { Readable } from "node:stream";
import { type Route, routes } from "./contract";
import { openLabd, passRefusedHeader, unreachable } from "./client";
import { relayPrefix } from "./relay-prefix";
import { sessionStore } from "./sessions";
import type { Viewer } from "./viewer";

export { relayPrefix };

// What every answer of the relay carries. A file a Mac uploaded is shown as
// labd shows it: never as a page of the web's that could run a script.
const always = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "sandbox; default-src 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
};

type Relayed = { route: Route; segments: string[] };

const relayed: Relayed[] = (Object.keys(routes) as Route[])
  .filter((route) => routes[route].relay)
  .map((route) => ({ route, segments: route.slice("GET ".length).split("/") }));

// A segment of a path that names one thing: not empty, no dot segment, and no
// slash in it once unescaped.
function oneSegment(raw: string): boolean {
  let s: string;
  try {
    s = decodeURIComponent(raw);
  } catch {
    return false;
  }
  return s !== "" && s !== "." && s !== ".." && !s.includes("/") && !s.includes("\\");
}

// What the browser asks of a file that labd sees too, so that a download
// resumes, and what labd answers of it that the browser sees.
const askedOfAFile = ["range", "if-range"];
const toldOfAFile = ["Accept-Ranges", "Content-Range", "Content-Disposition", "ETag", "Last-Modified"];

// The route of labd's a path asks for, if the relay passes it on.
export function relayedRoute(path: string): Route | undefined {
  const asked = path.split("/");
  return relayed.find(({ segments }) => {
    for (let i = 0; i < segments.length; i++) {
      const want = segments[i];
      if (/^\{[A-Za-z]+\.\.\.\}$/.test(want)) return asked.length > i && asked.slice(i).every(oneSegment);
      if (i >= asked.length) return false;
      if (/^\{[A-Za-z]+\}$/.test(want) ? !oneSegment(asked[i]) : asked[i] !== want) return false;
    }
    return asked.length === segments.length;
  })?.route;
}

function said(status: number, sentence: string, more: Record<string, string> = {}): Response {
  return new Response(`${sentence}\n`, {
    status,
    headers: { ...always, "Content-Type": "text/plain; charset=utf-8", ...more },
  });
}

// The relay's answer to a GET of pathname (the web's, below its base path)
// with this query, for viewer.
export async function relay(
  viewer: Viewer,
  pathname: string,
  search: string,
  from: Headers,
  signal?: AbortSignal,
): Promise<Response> {
  const path = pathname.startsWith(`${relayPrefix}/`) ? pathname.slice(relayPrefix.length) : "";
  const route = relayedRoute(path);
  if (!route) return said(404, "The relay passes on no such route.");
  const passOn: Record<string, string> = {};
  for (const name of askedOfAFile) {
    const value = from.get(name);
    if (value !== null) passOn[name] = value;
  }
  let res;
  try {
    res = await openLabd({ viewer, from, method: "GET", target: path + search, passOn, signal });
  } catch {
    // Not 502: the edge puts its own page in place of a 502 or a 504.
    return said(503, unreachable);
  }
  const headers: Record<string, string> = { ...always };
  const type = res.headers["content-type"];
  if (type) headers["Content-Type"] = type;
  for (const name of [...routes[route].tells, ...toldOfAFile]) {
    const value = res.headers[name.toLowerCase()];
    if (typeof value === "string") headers[name] = value;
  }
  // A pass labd did not take says what the browser can do: sign in again
  // when the session has ended, which the web has deleted.
  const refused = res.headers[passRefusedHeader];
  if (typeof refused === "string") headers["X-Lab-Pass-Refused"] = refused;
  if (refused === "session" && viewer.signedIn) await sessionStore().deleteSession(viewer.session);
  const status = res.statusCode ?? 503;
  return new Response(Readable.toWeb(res) as ReadableStream, { status, headers });
}
