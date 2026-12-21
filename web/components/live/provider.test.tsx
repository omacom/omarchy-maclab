// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/dom";
import { Interests, type LiveKey, useLive, useLiveState } from "@/lib/live";
import { LiveRefresh } from "@/components/live-refresh";
import { LiveProvider } from "./provider";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const opened: Source[] = [];
class Source extends EventTarget {
  static CLOSED = 2;
  readyState = 0;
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
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 204 }));
  router.refresh.mockClear();
  opened.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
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
  act(() => vi.advanceTimersByTime(2000));
  expect(stream.close).toHaveBeenCalledOnce();
  opened[1].send("open");
  act(() => vi.advanceTimersByTime(1000));
  expect(router.refresh).toHaveBeenCalledTimes(2);
  expect(page.container.textContent).toBe("connected");
  expect(opened).toHaveLength(2);
  await page.rerender(<LiveProvider><Status /></LiveProvider>);
  expect(opened[1].close).toHaveBeenCalledOnce();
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

test("equal keys keep the same interest through a render", async () => {
  const interests = new Set<readonly LiveKey[]>();
  const view = () => <Interests value={interests}><Status /></Interests>;
  const page = await render(view());
  const [before] = interests;
  await page.rerender(view());
  expect([...interests][0]).toBe(before);
  page.unmount();
  expect(interests.size).toBe(0);
});

test("events during a refetch cause one more refetch", async () => {
  const page = await render(<LiveProvider role="Admin"><Status /></LiveProvider>);
  const [stream] = opened;
  const pending = Promise.withResolvers<void>();
  router.refresh.mockImplementationOnce(() => pending.promise);
  stream.send("build");
  act(() => vi.advanceTimersByTime(150));
  expect(router.refresh).toHaveBeenCalledOnce();
  stream.send("device");
  stream.send("build");
  pending.resolve();
  await pending.promise;
  act(() => vi.advanceTimersByTime(150));
  expect(router.refresh).toHaveBeenCalledTimes(2);
  page.unmount();
});

test.each([0, Source.CLOSED])("retry with jitter, doubling until a minute and resetting after a stable stream (%i)", async (state) => {
  const page = await render(<LiveProvider role="Admin"><Status /></LiveProvider>);
  vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.75).mockReturnValue(0.5);
  for (const delay of [1000, 3500, 6000, 12000, 24000, 45000, 45000, 1500]) {
    const count = opened.length;
    const stream = opened.at(-1)!;
    stream.readyState = state;
    stream.send("error");
    expect(stream.close).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(opened).toHaveLength(count);
    await vi.advanceTimersByTimeAsync(1);
    expect(opened).toHaveLength(count + 1);
    opened.at(-1)!.send("open");
    if (count === 7) await vi.advanceTimersByTimeAsync(30_000);
  }
  page.unmount();
});

test("a full session keeps refreshing and retries with jitter until there is room", async () => {
  const capacity = vi.fn().mockResolvedValue({ status: 429 });
  vi.stubGlobal("fetch", capacity);
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  const page = await render(<LiveProvider role="Admin"><Status /></LiveProvider>);
  opened[0].readyState = Source.CLOSED;
  opened[0].send("error");
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  expect(page.container.textContent).toBe("refresh-only");
  router.refresh.mockClear();
  await vi.advanceTimersByTimeAsync(54_999);
  expect(capacity).toHaveBeenCalledOnce();
  vi.mocked(Math.random).mockReturnValue(0);
  await vi.advanceTimersByTimeAsync(65_001);
  expect(opened).toHaveLength(1);
  expect(router.refresh).toHaveBeenCalledTimes(2);
  expect(capacity).toHaveBeenCalledTimes(3);
  capacity.mockResolvedValue({ status: 204 });
  await vi.advanceTimersByTimeAsync(34_999);
  expect(opened).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(opened).toHaveLength(2);
  opened[1].send("open");
  await vi.advanceTimersByTimeAsync(150);
  expect(page.container.textContent).toBe("connected");
  expect(router.refresh).toHaveBeenCalledTimes(3);
  page.unmount();
});

test.each(["Status", "Performance"])("%s refreshes during steady traffic on the one shell stream", async (name) => {
  const page = await render(
    <LiveProvider role="Admin">
      {name === "Status" ? <Status /> : <LiveRefresh kinds={["job"]} />}
    </LiveProvider>,
  );
  expect(opened).toHaveLength(1);
  opened[0].send("serial");
  act(() => vi.advanceTimersByTime(200));
  expect(router.refresh).not.toHaveBeenCalled();
  for (let i = 0; i < 40; i++) {
    opened[0].send(name === "Status" ? "build" : "job");
    act(() => vi.advanceTimersByTime(50));
  }
  expect(router.refresh).toHaveBeenCalledTimes(2);
  page.unmount();
});
