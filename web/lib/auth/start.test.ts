import { afterEach, expect, test, vi } from "vitest";

const polled = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/lib/labd/sessions", () => ({
  checkStreams: async () => {},
  pollCuts: async () => {
    polled.n++;
    return { ok: true, status: 200, data: { cuts: [] } };
  },
}));
const started = vi.hoisted(() => ({ fails: 0 }));
vi.mock("./auth", () => ({
  auth: async () => {
    if (started.fails > 0) {
      started.fails--;
      throw new Error("no secret");
    }
    return {};
  },
}));

afterEach(() => {
  vi.useRealTimers();
});

test("asks labd for cuts when sign-in starts, and every half minute after", async () => {
  vi.useFakeTimers();
  const { startSignIn, cutsEvery } = await import("./start");
  expect(cutsEvery).toBe(30_000);
  startSignIn();
  await vi.advanceTimersByTimeAsync(0);
  expect(polled.n).toBe(1);
  await vi.advanceTimersByTimeAsync(29_000);
  expect(polled.n).toBe(1);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(polled.n).toBe(2);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(polled.n).toBe(4);
  // Started again, it polls no more often.
  startSignIn();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(polled.n).toBe(5);
});

test("a sign-in that cannot start yet is tried again at the next poll, and the cuts asked for then", async () => {
  vi.useFakeTimers();
  vi.resetModules();
  delete (globalThis as { labWebCutPoll?: unknown }).labWebCutPoll;
  const { startSignIn } = await import("./start");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  started.fails = 2;
  const before = polled.n;
  startSignIn();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(polled.n).toBe(before);
  // Said once, not at every poll.
  expect(error).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(polled.n).toBe(before + 1);
});
