import { Readable } from "node:stream";
import { labURL } from "@/lib/lab-url";
import { openLabd, passRefusedHeader } from "@/lib/labd/client";
import { followSession, full, sessionStore } from "@/lib/labd/sessions";
import { currentViewer } from "@/lib/labd/viewer";

const headers = { "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" };

export function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET" } });
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== labURL().origin)) {
    return new Response(null, { status: 403, headers });
  }
  const viewer = await currentViewer();
  if (!viewer.signedIn) return new Response(null, { status: 401, headers });
  if (full(viewer.session)) return new Response(null, { status: 429, headers });
  if (new URL(request.url).searchParams.has("capacity")) return new Response(null, { status: 204, headers });
  const stop = new AbortController();
  const remove = followSession(viewer, stop);
  if (!remove) return new Response(null, { status: 401, headers });
  // Three missed keepalives, including while opening or blocked on a write.
  const idle = setTimeout(() => stop.abort(), 45_000);
  let released = false;
  const forget = () => {
    if (released) return;
    released = true;
    clearTimeout(idle);
    remove();
  };
  const signal = AbortSignal.any([request.signal, stop.signal]);
  signal.addEventListener("abort", forget, { once: true });
  const answer = await openLabd({
    viewer,
    from: request.headers,
    method: "GET",
    target: "/api/stream",
    signal,
  }).catch(() => undefined);
  if (!answer) {
    forget();
    return new Response(null, { status: 503, headers });
  }
  if (answer.statusCode !== 200) {
    forget();
    answer.destroy();
    if (answer.headers[passRefusedHeader] === "session") await sessionStore().deleteSession(viewer.session);
    return new Response(null, { status: answer.statusCode ?? 503, headers });
  }
  if (answer.destroyed || answer.closed || answer.readableEnded) {
    forget();
    return new Response(null, { status: 503, headers });
  }
  answer.once("close", forget);
  answer.once("end", forget);
  signal.addEventListener("abort", () => answer.destroy(), { once: true });
  const active = await sessionStore().active(viewer.session).catch(() => false);
  if (!active || signal.aborted || released || answer.destroyed) {
    answer.destroy();
    forget();
    return new Response(null, { status: active && !signal.aborted ? 503 : 401, headers });
  }
  const body = Readable.toWeb(answer, {
    strategy: {
      highWaterMark: 64 * 1024,
      size: (chunk: Buffer) => chunk.byteLength,
    },
  });
  answer.on("data", () => idle.refresh());
  return new Response(body as ReadableStream, {
    headers: { ...headers, "Content-Type": "text/event-stream" },
  });
}
