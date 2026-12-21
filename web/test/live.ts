// Run the ten-minute check with LAB_WEB_SOAK=1 pnpm test test/built.test.ts --reporter=verbose -t 'idle streams'.
import { setTimeout as after } from "node:timers/promises";
import { expect } from "vitest";

// A read may contain part of a frame or several frames.
export function frames(body: NonNullable<Response["body"]>) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  return async () => {
    while (!pending.includes("\n\n")) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Stream ended before the next frame.");
      pending += value;
    }
    const end = pending.indexOf("\n\n") + 2;
    const frame = pending.slice(0, end);
    pending = pending.slice(end);
    return frame;
  };
}

export async function idleStreams(url: string, cookies: string[], count: () => number) {
  const stop = new AbortController();
  const duration = process.env.LAB_WEB_SOAK === "1" ? 600_000 : 17_000;
  try {
    const streams = await Promise.all(Array.from({ length: 100 }, async (_, i) => {
      const cookie = cookies[i % cookies.length];
      const response = await fetch(url, {
        headers: { cookie, "Accept-Encoding": "gzip, br" },
        signal: AbortSignal.any([stop.signal, AbortSignal.timeout(duration + 30_000)]),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/);
      expect(response.headers.get("content-encoding")).toBeNull();
      expect(response.headers.get("x-accel-buffering")).toBe("no");
      const next = frames(response.body!);
      expect(await next()).toBe(": maclab stream\n\n");
      const stream = { beats: 0, last: performance.now(), ended: false };
      void (async () => {
        while (await next() === ": keepalive\n\n") {
          stream.beats++;
          stream.last = performance.now();
        }
      })().catch(() => {}).finally(() => { stream.ended = true; });
      return stream;
    }));
    const start = performance.now();
    do {
      await after(1000);
      expect(count()).toBe(100);
      expect(streams.some((s) => s.ended || performance.now() - s.last > 22_000)).toBe(false);
    } while (performance.now() - start < duration || streams.some((s) => !s.beats));
    const beats = streams.map((s) => s.beats);
    expect(Math.min(...beats)).toBeGreaterThanOrEqual(Math.floor((duration - 1000) / 15_000));
    console.log(`100 idle streams held for ${Math.floor((performance.now() - start) / 1000)}s, keepalives per stream ${Math.min(...beats)}–${Math.max(...beats)}`);
  } finally {
    stop.abort();
  }
  await expect.poll(count, { timeout: 2000 }).toBe(0);
  console.log("Open streams after disconnect: 0");
}
