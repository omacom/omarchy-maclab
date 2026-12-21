import { Readable } from "node:stream";
import { openLabd, passRefusedHeader } from "@/lib/labd/client";
import { followSession, sessionStore } from "@/lib/labd/sessions";
import { currentViewer } from "@/lib/labd/viewer";

const headers = { "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" };

export function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET" } });
}

export async function GET(request: Request) {
  const viewer = await currentViewer();
  if (!viewer.signedIn) return new Response(null, { status: 401, headers });
  const stop = new AbortController();
  const forget = followSession(viewer, stop);
  const signal = AbortSignal.any([request.signal, stop.signal]);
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
  answer.once("close", forget);
  if (answer.statusCode !== 200) {
    answer.destroy();
    if (answer.headers[passRefusedHeader] === "session") await sessionStore().deleteSession(viewer.session);
    return new Response(null, { status: answer.statusCode ?? 503, headers });
  }
  return new Response(Readable.toWeb(answer) as ReadableStream, {
    headers: { ...headers, "Content-Type": "text/event-stream" },
  });
}
