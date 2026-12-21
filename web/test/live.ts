// Run the ten-minute check with LAB_WEB_SOAK=1 pnpm test test/built.test.ts --reporter=verbose -t 'idle streams'.
import { setTimeout as after } from "node:timers/promises";
import { expect } from "vitest";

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
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      expect((await reader.read()).value).toBe(": maclab stream\n\n");
      const stream = { beats: 0, last: performance.now(), ended: false };
      void (async () => {
        let pending = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          pending += value;
          while (pending.startsWith(": keepalive\n\n")) {
            pending = pending.slice(": keepalive\n\n".length);
            stream.beats++;
            stream.last = performance.now();
          }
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
