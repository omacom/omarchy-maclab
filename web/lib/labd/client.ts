// The one way the web reaches labd: over labd's socket for the web, with a
// Web pass made for each call of a signed-in person and none for a
// signed-out viewer. Every page, server action and the read relay call labd
// through here.

import { type IncomingMessage, request } from "node:http";
import { isIP } from "node:net";
import { type Route, type Routes, routes } from "./contract";
import { mintOwnPass, mintPass, passHeader } from "./pass";
import { followRead } from "./reads";
import type { Viewer } from "./viewer";

// Where labd makes the web's socket on the mini (the plan's "Sockets and users").
export const labdSocket = () => process.env.LAB_WEB_LABD_SOCKET || "/var/lab-web/run/labd.sock";

// The header labd takes the browser's address from on the web's socket, and
// the one the tunnel names it in to the web.
const clientIPHeader = "X-Lab-Client-IP";
const tunnelIPHeader = "cf-connecting-ip";

// A call read whole gives up after this long, past the longest labd holds
// an answer of its own (a build's log asked to wait: 50 s); the relay's
// calls last as long as the browser's.
const patience = 60_000;

// What is said when labd cannot be asked.
export const unreachable = "labd is not answering: try again in a moment.";

// The browser's address, as the tunnel named it to the web, or none.
export function clientIP(from: Headers | undefined): string | undefined {
  const named = from?.get(tunnelIPHeader)?.trim();
  return named && isIP(named) ? named : undefined;
}

// The web itself, for its own calls (/api/web/), which its own pass carries.
export const webItself = { webItself: true } as const;

// Who a call is made for: a viewer, or the web itself.
export type Caller = Viewer | typeof webItself;

export type Asked = {
  viewer: Caller;
  // The headers of the browser's request to the web: the browser's address
  // is taken from them.
  from?: Headers;
  method: string;
  target: string;
  body?: string;
  // Headers of the browser's that labd is to see too, as a file's range.
  passOn?: Record<string, string>;
  signal?: AbortSignal;
};

// labd's answer as it comes, to be read by the caller. It rejects only when
// labd cannot be asked.
export async function openLabd({ viewer, from, method, target, body, passOn, signal }: Asked): Promise<IncomingMessage> {
  const headers: Record<string, string> = { ...passOn, "User-Agent": "lab-web", Accept: "*/*" };
  const ip = clientIP(from);
  if (ip) headers[clientIPHeader] = ip;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    headers["Content-Length"] = String(Buffer.byteLength(body));
  }
  // A pass for this call alone, made as it is sent. Why none could be made
  // is said in the web's log: never the key, a pass or the target, which
  // may name a token.
  if ("webItself" in viewer || viewer.signedIn) {
    try {
      headers[passHeader] = "webItself" in viewer ? await mintOwnPass(method, target) : await mintPass(viewer, method, target);
    } catch (err) {
      console.error(`web: no Web pass: ${(err as Error).message}`);
      throw err;
    }
  }
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: labdSocket(), method, path: target, headers, signal }, resolve);
    req.once("error", reject);
    req.end(body);
  });
}

// labd's answer, read whole: its status, headers and body.
export type Answer = {
  status: number;
  headers: IncomingMessage["headers"];
  body: Buffer;
};

export async function askLabd(asked: Asked): Promise<Answer | undefined> {
  const stop = new AbortController();
  const { viewer } = asked;
  let forget;
  if (asked.method === "GET" && "signedIn" in viewer && viewer.signedIn) {
    forget = followRead(viewer, stop);
    if (!forget) return;
  }
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(patience), ...(asked.signal ? [asked.signal] : [])]);
  try {
    const res = await openLabd({ ...asked, signal });
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk as Buffer);
    return { status: res.statusCode ?? 503, headers: res.headers, body: Buffer.concat(chunks) };
  } catch {
    return undefined;
  } finally {
    forget?.();
  }
}

// What a call of a route takes: its path's parameters, its query (asked for
// when one of its parameters is required) and its body.
type Takes<R extends Route> = (Routes[R]["params"] extends Record<string, never>
  ? { params?: undefined }
  : { params: Routes[R]["params"] }) &
  (Record<string, never> extends Routes[R]["query"] ? { query?: Routes[R]["query"] } : { query: Routes[R]["query"] }) &
  (undefined extends Routes[R]["body"] ? { body?: Routes[R]["body"] } : { body: Routes[R]["body"] });

type Value = string | number | boolean;

// The target of a route with these parameters and query: each parameter
// escaped as one segment of the path, or, for {name...}, as segments.
export function targetOf(
  route: Route,
  params: Record<string, Value> = {},
  query: Record<string, Value | undefined> = {},
): string {
  const path = route
    .slice(route.indexOf(" ") + 1)
    .replace(/\{([A-Za-z]+)(\.\.\.)?\}/g, (_, name: string, rest?: string) => {
      const value = params[name] === undefined ? "" : String(params[name]);
      if (value === "") throw new Error(`${route}: no ${name}`);
      return rest ? value.split("/").map(encodeURIComponent).join("/") : encodeURIComponent(value);
    });
  const q = new URLSearchParams(
    Object.entries(query).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])),
  ).toString();
  return q ? `${path}?${q}` : path;
}

// What came of a call, as the web acts on it (lib/labd/answer.ts).
export type Called<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; refusal: Refusal };

export type Refusal =
  // labd could not be asked, or answered with something it never says.
  | { kind: "unreachable" }
  // The person's session has ended: the web signs the browser out.
  | { kind: "session ended" }
  // The person is Blocked: labd's sentence says so.
  | { kind: "blocked"; sentence: string }
  // Anything else labd refused, with its status and its one sentence.
  | { kind: "refused"; status: number; sentence: string; passRefused: boolean };

// labd's header that says, of a pass it did not take, what the web can do.
export const passRefusedHeader = "x-lab-pass-refused";

// A refusal from labd's answer, mapped once: its pass header first, then its
// status.
export function refusalOf(answer: Answer | undefined): Refusal {
  if (!answer) return { kind: "unreachable" };
  const sentence = answer.body.toString("utf8").trim();
  switch (answer.headers[passRefusedHeader]) {
    case "session":
      return { kind: "session ended" };
    case "blocked":
      return { kind: "blocked", sentence };
    case "pass":
      return { kind: "refused", status: answer.status, sentence, passRefused: true };
  }
  if (answer.status >= 500 && !sentence) return { kind: "unreachable" };
  return { kind: "refused", status: answer.status, sentence, passRefused: false };
}

// A route of labd's, called for viewer, its answer read as the contract says.
export async function callLabd<R extends Route>(
  viewer: Caller,
  route: R,
  takes: Takes<R>,
  from?: Headers,
): Promise<Called<Routes[R]["answer"]>> {
  const { media, credential } = routes[route];
  if (media === "stream") throw new Error(`${route} is a stream: open it with openLabd`);
  // The web's own pass goes to the web's own calls alone, and to nothing else.
  if ((credential === "the web's own pass") !== ("webItself" in viewer)) {
    throw new Error(`${route} is called with ${credential === "the web's own pass" ? "" : "no "}pass of the web's own`);
  }
  const t = takes as { params?: Record<string, Value>; query?: Record<string, Value>; body?: unknown };
  const answer = await askLabd({
    viewer,
    from,
    method: route.slice(0, route.indexOf(" ")),
    target: targetOf(route, t.params, t.query),
    body: t.body === undefined ? undefined : JSON.stringify(t.body),
  });
  if (!answer || answer.status < 200 || answer.status > 299) return { ok: false, refusal: refusalOf(answer) };
  let data: unknown;
  try {
    data =
      media === "json"
        ? JSON.parse(answer.body.toString("utf8"))
        : media === "text"
          ? answer.body.toString("utf8")
          : new Uint8Array(answer.body);
  } catch {
    return { ok: false, refusal: { kind: "unreachable" } };
  }
  return { ok: true, status: answer.status, data: data as Routes[R]["answer"] };
}
