// @vitest-environment jsdom
import { act, useState } from "react";
import { expect, test, vi } from "vitest";
import { LiveLog } from "@/components/jobs/live-log";
import { render } from "./render";

test("a reconnect asks at labd's next offset, even for equal messages and multiline text", async () => {
  const event = (msg: string) => ({ time: "2026-01-01T00:00:00Z", msg });
  const first = event("<img>\na");
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ job: { events: [first] }, next: 301, more: true }))
    .mockResolvedValueOnce(Response.json({ job: { events: [event("end")] }, next: 302, more: false }));
  vi.stubGlobal("fetch", fetcher);
  try {
    let change!: (n: number) => void;
    function View() {
      const [next, update] = useState(300);
      change = update;
      return <LiveLog id="j-live" next={next} events={[next === 300 ? first : event("end")]} live={next === 300} />;
    }
    const el = await render(<View />);
    await act(async () => change(302));
    expect(fetcher.mock.calls.map((c) => c[0])).toEqual(["/relay/api/jobs/j-live/view?offset=300", "/relay/api/jobs/j-live/view?offset=301"]);
    expect([...el.querySelectorAll("li span")].map((e) => e.textContent)).toEqual([first.msg, first.msg, "end"]);
    expect(el.querySelector("img")).toBeNull();
    await act(async () => change(301));
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("an older page reaches the first event and the full log", async () => {
  const event = (msg: string) => ({ msg, time: "2026-01-01T00:00:00Z" });
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ start: 0, next: 3, more: true, job: { events: [event("first"), event("second"), event("third")] } }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const el = await render(<LiveLog id="j" start={2} next={3} events={[event("third")]} live={false} />);
    expect(el.textContent).toContain("2 earlier lines");
    expect(el.querySelector("a")?.href).toContain("/relay/api/jobs/j/log");
    await act(async () => el.querySelector("button")!.click());
    expect(fetcher.mock.calls[0][0]).toContain("offset=0");
    expect([...el.querySelectorAll("li span")].map((e) => e.textContent)).toEqual(["first", "second", "third"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("the bounded log says how many lines slipped out", async () => {
  const event = { time: "2026-01-01T00:00:00Z", msg: "repeat" };
  const fetcher = vi.fn(async (url: string) => {
    const start = Number(url.split("=")[1]);
    return Response.json({ start, next: start + 256, more: start < 769, job: { events: Array(256).fill(event) } });
  });
  vi.stubGlobal("fetch", fetcher);
  try {
    let change!: (n: number) => void;
    function View() {
      const [next, set] = useState(1);
      change = set;
      return <LiveLog id="j" start={0} next={next} events={[event]} live />;
    }
    const el = await render(<View />);
    await act(async () => change(1025));
    expect(el.querySelectorAll("li")).toHaveLength(1024);
    expect(el.textContent).toContain("1 earlier line");
    expect(el.textContent).toContain("dropped");
  } finally {
    vi.unstubAllGlobals();
  }
});
