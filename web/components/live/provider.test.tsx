// @vitest-environment jsdom
import { Updated } from "@/components/fleet/elapsed";
import { Refresh } from "@/components/refresh";
import { Refresh as ResultsRefresh } from "@/components/results/refresh";
import { SearchBox } from "@/components/docs/search-box";
import { FilterBar } from "@/components/results/filter-bar";
import Link from "@/components/link";
import { act, startTransition, Suspense, use, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/dom";
import { Interests, type LiveKey, useLive, useLiveState } from "@/lib/live";
import { LiveRefresh } from "@/components/live-refresh";
import { LiveProvider } from "./provider";

vi.mock("next/link", () => ({ default: ({ prefetch, href }: { prefetch: boolean; href: string }) => <a href={href} data-preload={String(prefetch)}>Mac</a> }));

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/docs", useSearchParams: () => new URLSearchParams() }));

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
  router.refresh.mockReset();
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
  act(() => vi.advanceTimersByTime(49));
  expect(router.refresh).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(1050));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  stream.send("error");
  expect(page.container.textContent).toBe("reconnecting");
  act(() => vi.advanceTimersByTime(2000));
  expect(stream.close).toHaveBeenCalledOnce();
  opened[1].send("open");
  act(() => vi.advanceTimersByTime(150));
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
  act(() => vi.advanceTimersByTime(1000));
  expect(router.refresh).toHaveBeenCalledOnce();
  stream.send("device");
  stream.send("build");
  act(() => vi.advanceTimersByTime(3000));
  expect(router.refresh).toHaveBeenCalledOnce();
  await act(async () => pending.resolve());
  act(() => vi.advanceTimersByTime(1000));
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
  router.refresh.mockReset();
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
  await vi.advanceTimersByTimeAsync(1000);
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

test("100 links and 20 events in five seconds need no preload and at most five refreshes", async () => {
  const starts: number[] = [];
  let last = 0;
  let sent = 0;
  router.refresh.mockImplementation(() => { last = sent; starts.push(performance.now()); });
  const page = await render(<LiveProvider role="Admin"><Status />
    {Array.from({ length: 100 }, (_, i) => <Link key={i} href={`/fleet?mac=${i}`}>Mac {i}</Link>)}
  </LiveProvider>);
  expect(page.container.querySelectorAll("a[data-preload=false]")).toHaveLength(100);
  for (let i = 0; i < 20; i++) {
    sent++;
    opened[0].send("device");
    act(() => vi.advanceTimersByTime(250));
  }
  act(() => vi.advanceTimersByTime(1750));
  expect(last).toBe(20);
  expect(starts).toEqual([150, 1350, 2550, 3750, 4950]);
  expect(router.refresh.mock.calls.length).toBeLessThanOrEqual(5);
  expect(fetch).not.toHaveBeenCalled();
  page.unmount();
});

test("a router returning void stays busy until the new page commits", async () => {
  const slow = Promise.withResolvers<string>();
  function Page() {
    const [result, setResult] = useState<Promise<string> | null>(null);
    useLive(["fleet"]);
    router.refresh.mockImplementation(() => {
      startTransition(() => setResult(slow.promise));
    });
    return result ? use(result) : "first";
  }
  const page = await render(<Suspense fallback="loading"><LiveProvider role="Admin"><Page /></LiveProvider></Suspense>);
  opened[0].send("job");
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  opened[0].send("device");
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(page.container.textContent).toBe("first");
  expect(router.refresh).toHaveBeenCalledOnce();
  await act(async () => {
    slow.resolve("current");
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(page.container.textContent).toBe("current");
  expect(router.refresh).toHaveBeenCalledTimes(2);
  page.unmount();
});

vi.mock("next/form", () => ({ default: ({ prefetch }: { prefetch: boolean }) => <form data-preload={String(prefetch)} /> }));

test("search and filters wait for submission", async () => {
  const page = await render(<>
    <SearchBox action="/docs/search" />
    <FilterBar bar={{ Action: "/results", Hidden: null, Selects: null, Dates: null, HasCheck: true, Confirmed: false,
      Count: 0, CountWords: "", Verb: "", Chips: null, Clear: "", Exports: null, NoneMatches: false }} />
  </>);
  expect(page.container.querySelectorAll("form[data-preload=false]")).toHaveLength(2);
  page.unmount();
});

test.each([Refresh, ResultsRefresh])("the page and shell share the minute refresh (%#)", async PageRefresh => {
  const page = await render(<LiveProvider><PageRefresh /></LiveProvider>);
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(router.refresh).toHaveBeenCalledOnce();
  page.unmount();
});

test("asking again while a minute refresh is pending queues one follow-up", async () => {
  const slow = Promise.withResolvers<void>();
  router.refresh.mockImplementationOnce(() => slow.promise);
  const page = await render(<LiveProvider><Updated at={new Date().toISOString()} /></LiveProvider>);
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  const ask = page.container.querySelector("button")!;
  act(() => { ask.click(); ask.click(); });
  expect(router.refresh).toHaveBeenCalledOnce();
  await act(async () => slow.resolve());
  expect(router.refresh).toHaveBeenCalledTimes(2);
  page.unmount();
});

test("an idle stream starts a refresh 150 ms after its first change", async () => {
  const page = await render(<LiveProvider role="Admin"><Status /></LiveProvider>);
  const starts: number[] = [];
  const begin = performance.now();
  router.refresh.mockImplementation(() => { starts.push(performance.now() - begin); });
  opened[0].send("device");
  act(() => vi.advanceTimersByTime(1000));
  opened[0].send("device");
  act(() => vi.advanceTimersByTime(1500));
  expect(starts).toEqual([150, 1350]);
  page.unmount();
});

test("an action takes the place of a scheduled refresh at once", async () => {
  const page = await render(<LiveProvider role="Admin"><Status /><Updated at={new Date().toISOString()} /></LiveProvider>);
  opened[0].send("device");
  act(() => vi.advanceTimersByTime(50));
  act(() => page.container.querySelector("button")!.click());
  expect(router.refresh).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(2000));
  expect(router.refresh).toHaveBeenCalledOnce();
  page.unmount();
});

test("a hidden tab waits until shown and catches up once", async () => {
  const page = await render(<LiveProvider role="Admin"><Status /></LiveProvider>);
  opened[0].send("device");
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  act(() => vi.advanceTimersByTime(60_000));
  opened[0].send("device");
  expect(router.refresh).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(router.refresh).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(2000));
  expect(router.refresh).toHaveBeenCalledOnce();
  page.unmount();
});
