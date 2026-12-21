// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/dom";
import { useLive, useLiveState } from "@/lib/live";
import { LiveProvider } from "./provider";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const opened: Source[] = [];
class Source extends EventTarget {
  static CLOSED = 2;
  constructor(readonly url: string) {
    super();
    opened.push(this);
  }
  close = vi.fn();
  send(type: string) {
    act(() => { this.dispatchEvent(new Event(type)); });
  }
}

function Status() {
  useLive(["status"]);
  return <output>{useLiveState()}</output>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("EventSource", Source);
  router.refresh.mockClear();
  opened.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("one connection, only events touching Status, one refresh for a burst and one on recovery", async () => {
  const page = await render(<LiveProvider role="Admin"><Status /></LiveProvider>);
  const [stream] = opened;
  expect(stream.url).toBe("/live");
  stream.send("open");
  expect(page.container.textContent).toBe("connected");
  stream.send("serial");
  stream.send("screen");
  stream.send("buildlog");
  act(() => vi.advanceTimersByTime(1000));
  expect(router.refresh).not.toHaveBeenCalled();
  stream.send("build");
  act(() => vi.advanceTimersByTime(100));
  stream.send("build");
  act(() => vi.advanceTimersByTime(100));
  expect(router.refresh).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1000));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  stream.send("error");
  expect(page.container.textContent).toBe("reconnecting");
  stream.send("open");
  act(() => vi.advanceTimersByTime(1000));
  expect(router.refresh).toHaveBeenCalledTimes(2);
  expect(page.container.textContent).toBe("connected");
  expect(opened).toHaveLength(1);
  await page.rerender(<LiveProvider><Status /></LiveProvider>);
  expect(stream.close).toHaveBeenCalledOnce();
  expect(page.container.textContent).toBe("refresh-only");
  page.unmount();
});

test.each([undefined, "Signed in, no role"])("no stream for %s, still refreshed every minute", async (role) => {
  const page = await render(<LiveProvider role={role}><Status /></LiveProvider>);
  expect(page.container.textContent).toBe("refresh-only");
  expect(opened).toHaveLength(0);
  act(() => vi.advanceTimersByTime(60_000));
  expect(router.refresh).toHaveBeenCalledOnce();
  page.unmount();
});
