import { expect, test, vi } from "vitest";
import { idleStreams } from "./live";
vi.mock("node:timers/promises", () => ({ setTimeout: (ms: number) => new Promise((done) => setTimeout(done, ms)) }));

test.each([false, true])("the short check accepts a delayed keepalive or one joined to a split opening: %s", async (split) => {
  vi.useFakeTimers();
  vi.stubEnv("LAB_WEB_SOAK", "0");
  let count = 0;
  vi.stubGlobal("fetch", async (_: string, { signal }: RequestInit) => new Response(new ReadableStream({
    start(controller) {
      count++;
      const send = (text: string) => controller.enqueue(new TextEncoder().encode(text));
      if (split) {
        send(": maclab");
        send(" stream\n\n: keepalive\n\n");
      } else {
        send(": maclab stream\n\n");
        setTimeout(() => send(": keepalive\n\n"), 19_000);
      }
      signal!.addEventListener("abort", () => {
        count--;
        controller.close();
      });
    },
  }), { headers: { "content-type": "text/event-stream", "x-accel-buffering": "no" } }));
  try {
    const check = idleStreams("/live", ["one"], () => count);
    await Promise.all([check, vi.advanceTimersByTimeAsync(23_000)]);
    expect(count).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
