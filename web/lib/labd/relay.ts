// The read relay: the one way a browser reads labd, for what a page fetches
// once it is open. It passes on a GET of a route the contract marks for it
// (x-lab-relay), as the viewer, and nothing else: no other route, no other
// method. Its answers are the viewer's alone and kept by nobody.

import { Readable } from "node:stream";
import { type Route, routes } from "./contract";
import { labURL } from "@/lib/lab-url";
import { callLabd, openLabd, passRefusedHeader, unreachable } from "./client";
import { relayPrefix } from "./relay-prefix";
import { followRead, unconfirmed } from "./reads";
import { followSession, sessionStore } from "./sessions";
import type { Viewer } from "./viewer";

export { relayPrefix };

const watches = new Map<string, number>();
const maxWatching = 4;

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
export async function relay(viewer: Viewer, pathname: string, search: string, from: Headers, signal?: AbortSignal): Promise<Response> {
  const path = pathname.startsWith(`${relayPrefix}/`) ? pathname.slice(relayPrefix.length) : "";
  const route = relayedRoute(path);
  if (!route) return said(404, "The relay passes on no such route.");
  const passOn: Record<string, string> = {};
  for (const name of askedOfAFile) {
    const value = from.get(name);
    if (value !== null) passOn[name] = value;
  }
  const fullLog = route === "GET /api/jobs/{id}/log";
  const watching =
    route === "GET /api/devices/{name}/logs" ||
    route === "GET /api/devices/{name}/screens/{file}" ||
    route === "GET /api/devices/{name}/screens";
  const stop = new AbortController();
  let forget: (() => void) | undefined;
  if (watching || fullLog) {
    const origin = from.get("origin");
    if (from.get("sec-fetch-site") === "cross-site" || (origin && origin !== labURL().origin))
      return said(403, "This request must come from the lab.");
    if (!viewer.signedIn || unconfirmed.has(viewer.session)) return said(401, "Sign in to watch a Mac.");
    const key = viewer.session;
    const count = watches.get(key) ?? 0;
    if (count >= maxWatching) return said(429, "Close another screen, journal or log and try again.");
    const remove = followSession(viewer, stop);
    if (!remove) return said(401, "Sign in to watch a Mac.");
    watches.set(key, count + 1);
    signal = AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]);
    const leave = watching ? watchMac(viewer, path, from, stop) : undefined;
    let closed = false;
    const deadline = setTimeout(() => stop.abort(), 50000);
    forget = () => {
      if (closed) return;
      closed = true;
      remove();
      leave?.();
      clearTimeout(deadline);
      const n = watches.get(key) ?? 1;
      if (n === 1) watches.delete(key);
      else watches.set(key, n - 1);
    };
  } else if (viewer.signedIn) {
    forget = followRead(viewer, stop);
    if (!forget) return said(401, "This view ended.");
    signal = AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]);
  }
  if (forget && signal) {
    signal.addEventListener("abort", forget, { once: true });
    if (signal.aborted) {
      forget();
      return said(401, "This view ended.");
    }
  }
  let res;
  try {
    res = await openLabd({ viewer, from, method: "GET", target: path + search, passOn, signal });
    if (forget) {
      if (res.closed || signal?.aborted) {
        forget();
        res.destroy();
        return said(503, unreachable);
      }
      res.once("close", forget);
      res.once("end", forget);
    }
  } catch {
    forget?.();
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
  if (refused === "session" && viewer.signedIn) {
    forget?.();
    await sessionStore().deleteSession(viewer.session);
  }
  const status = res.statusCode ?? 503;
  return new Response(Readable.toWeb(res, { strategy: { highWaterMark: 65536, size: (chunk: Buffer) => chunk.byteLength } }) as ReadableStream, {
    status,
    headers,
  });
}

// One access check per session and Mac, even with several tabs open.
// A kept file can outlive watching, but only while labd still offers it.
type Poll = { readers: Map<AbortController, string>; timer?: ReturnType<typeof setTimeout> };
const polls = new Map<string, Poll>();

function watchMac(viewer: Viewer & { signedIn: true }, path: string, from: Headers, stop: AbortController) {
  const name = decodeURIComponent(path.split("/")[3]);
  const key = JSON.stringify([viewer.session, name]);
  const poll: Poll = polls.get(key) ?? { readers: new Map() };
  poll.readers.set(stop, path);
  if (!polls.has(key)) {
    polls.set(key, poll);
    const cut = () => {
      for (const reader of poll.readers.keys()) reader.abort();
    };
    const check = async () => {
      const limit = setTimeout(cut, 2000);
      try {
        const answer = await callLabd(viewer, "GET /api/macs/{name}", { params: { name }, query: { tab: "live" } }, from);
        const live = answer.ok && answer.data.Live;
        if (!live) return cut();
        if (live.NotNow) {
          for (const [reader, target] of poll.readers) {
            if (!live.Screen?.endsWith(target)) reader.abort();
          }
        }
        if (poll.readers.size) poll.timer = setTimeout(check, 1000);
      } catch {
        cut();
      } finally {
        clearTimeout(limit);
      }
    };
    poll.timer = setTimeout(check, 1000);
  }
  return () => {
    poll.readers.delete(stop);
    if (!poll.readers.size) {
      clearTimeout(poll.timer);
      polls.delete(key);
    }
  };
}
