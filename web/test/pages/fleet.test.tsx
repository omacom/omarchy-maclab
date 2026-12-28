// @vitest-environment jsdom

import { act, type ReactNode, useState } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { changeWindow, endLease, queueJob, takeLease } from "@/app/(lab)/fleet/actions";
import { inspect } from "@/app/(lab)/fleet/data";
import FleetLayout from "@/app/(lab)/fleet/layout";
import FleetLoading from "@/app/(lab)/fleet/loading";
import FleetPage from "@/app/(lab)/fleet/page";
import { forget as forgetJobs } from "@/app/(lab)/jobs/fixtures";
import MacsLayout from "@/app/(lab)/macs/layout";
import MacLoading from "@/app/(lab)/macs/[name]/loading";
import MacPage from "@/app/(lab)/macs/[name]/page";
import { render as mount } from "@/test/dom";
import { LatencyChart, TimelineChart } from "@/components/fleet/charts";
import { Inspector } from "@/components/fleet/inspector";
import { timelineTicks } from "@/lib/fleet/charts";
import { forget, labdWhen } from "@/lib/fleet/played";
import type { BootLatency, TimelineState } from "@/lib/fleet/types";
import latency from "@/test/fixtures/fleet/latency.json";
import type { Job } from "@/lib/jobs/types";
import jobs from "@/test/fixtures/jobs/jobs.json";
import { axeViolations, byText, click, render } from "./render";
import { NotFound, router } from "./mocks";

vi.mock("next/navigation", async () => (await import("./mocks")).navigation);
vi.mock("next/link", async () => ({ default: (await import("./mocks")).Link }));

function as(viewer: string, state = "") {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", viewer);
  vi.stubEnv("LAB_WEB_FIXTURE_STATE", state);
}

beforeEach(() => {
  vi.clearAllMocks();
  forget();
  forgetJobs();
});
afterEach(() => vi.unstubAllEnvs());

const fleet = async (params: Record<string, string> = {}) => render(await FleetPage({ searchParams: Promise.resolve(params) } as never));
const mac = async (name: string, tab?: string) =>
  render(await MacPage({ params: Promise.resolve({ name }), searchParams: Promise.resolve(tab ? { tab } : {}) } as never));
const macRows = (root: ParentNode) => [...root.querySelectorAll("tbody tr")].filter((r) => !r.querySelector("th[scope=rowgroup]"));
const chips = (root: ParentNode) => [...root.querySelectorAll("th[scope=rowgroup]")].map((r) => text(r));
const rows = (root: HTMLElement) => macRows(root).map((r) => r.querySelector("td a .font-mono")?.textContent);
const rowOf = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll<HTMLTableRowElement>("table[class] tbody tr")].find((r) => r.querySelector("td a .font-mono")?.textContent === name)!;
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const cells = (tr: Element | null) => [...(tr?.children ?? [])].map((c) => text(c)).join(" ");

// once waits for what labd's played answer does to the page: the first
// read of a fixture is the disk's.
async function once(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await act(async () => new Promise((r) => setTimeout(r, 10)));
}
const enabled = (root: ParentNode, label: string | RegExp) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (typeof label === "string" ? text(b) === label || b.getAttribute("aria-label") === label : label.test(text(b))) && !b.disabled,
  );

describe("Fleet", () => {
  test.each(["maintainer", "admin", "m-team"])("lists every Mac for %s, in labd's order", async (viewer) => {
    as(viewer);
    const root = await fleet();
    expect(rows(root)).toEqual(["m1-mini", "m1-air", "m1-pro", "m2-air", "m2-max", "m3-air", "m3-pro", "m3-max", "m4-pro", "m4-max"]);
    expect(root.textContent).toContain("10 Macs");
    expect(await axeViolations(root)).toEqual([]);
  });

  test("shows every state labd reports in the design's words and colour", async () => {
    as("maintainer");
    const root = await fleet();
    const look = (name: string) => {
      const cell = rowOf(root, name).querySelectorAll("td")[1];
      return [text(cell), cell.querySelector("[aria-hidden=true]")?.className.match(/bg-status-[a-z-]+|border-ink-quiet/)?.[0] ?? "none"];
    };
    expect(Object.fromEntries(["m1-mini", "m3-pro", "m2-max", "m1-pro", "m4-max", "m4-pro", "m3-air", "m1-air", "m3-max"].map((n) => [n, look(n)]))).toEqual({
      "m1-mini": ["Needs hands", "bg-status-needs-hands"],
      "m3-pro": ["Recovering", "bg-status-recovering"],
      "m2-max": ["Running a job", "bg-status-leased"],
      "m1-pro": ["Leased", "bg-status-leased"],
      "m4-max": ["Idle", "bg-status-idle"],
      "m4-pro": ["Needs baseline", "border-ink-quiet"],
      "m3-air": ["Paused", "border-ink-quiet"],
      "m1-air": ["Outside its window", "border-ink-quiet"],
      "m3-max": ["Offline", "none"],
    });
  });

  test("says who holds each Lease until when, and what each Mac runs", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-20T04:10:00Z"));
      as("m-team");
      const root = await fleet();
      expect(text(rowOf(root, "m1-pro").querySelectorAll("td")[4])).toMatch(/^You until \w{3} \d\d:\d\d AEST$/);
      expect(text(rowOf(root, "m2-max").querySelectorAll("td")[4])).toMatch(/^@ada until /);
      expect(text(rowOf(root, "m2-max").querySelectorAll("td")[5])).toMatch(/^job 1047\d\d:\d\d:\d\d$/);
      expect(text(rowOf(root, "m4-max").querySelectorAll("td")[4])).toBe("—");
      expect(root.textContent).toContain("m1-mini needs hands: stopped answering");
    } finally {
      vi.useRealTimers();
    }
  });

  test("Mine keeps its heading when My Macs fails after Fleet loads", async () => {
    as("maintainer");
    const root = await fleet({ show: "mine", fixture: "error" });
    expect(root.textContent).toContain("labd is not answering.");
    expect(text(root.querySelector("h1"))).toBe("My Macs");
  });

  test("Mine gives the Notice anchor to the Mac's row", async () => {
    as("volunteer");
    const root = await fleet({ show: "mine" });
    expect(rowOf(root, "m2-air").id).toBe("mac-m2-air");
  });

  test("shows a Volunteer only their own Mac, with who holds its Lease until when, and no chart", async () => {
    as("volunteer");
    const root = await fleet();
    expect(rows(root)).toEqual(["m2-air"]);
    expect(text(rowOf(root, "m2-air").querySelectorAll("td")[4])).toMatch(/^@ravi until \w{3} \d\d:\d\d AEST$/);
    expect(root.querySelector("#latency-title")).toBeNull();
    expect(root.querySelector("select[name=show]")).toBeNull();
    expect(await axeViolations(root)).toEqual([]);
  });

  test("is not found for one with no role, as labd answers", async () => {
    as("no-role");
    await expect(fleet()).rejects.toBeInstanceOf(NotFound);
  });

  test("asks a signed-out viewer to sign in", async () => {
    as("signed-out");
    expect((await fleet()).textContent).toContain("Sign in to see this page");
  });

  test("filters by state and by the Leases one holds, from the address", async () => {
    as("maintainer");
    expect(rows(await fleet({ state: "needs-hands" }))).toEqual(["m1-mini"]);
    expect(rows(await fleet({ show: "leased" }))).toEqual(["m2-max"]);
    const root = await fleet({ state: "idle" });
    expect(root.querySelector<HTMLSelectElement>("select[name=state]")!.value).toBe("idle");
    expect(root.textContent).toContain("1 of 10 Macs");
  });

  test("a changed filter asks for its address", async () => {
    as("maintainer");
    const root = await fleet({ sort: "name" });
    const state = root.querySelector<HTMLSelectElement>("select[name=state]")!;
    state.value = "recovering";
    await act(async () => state.dispatchEvent(new Event("change", { bubbles: true })));
    expect(router.push).toHaveBeenCalledWith("/fleet?state=recovering&sort=name");
  });

  test("sorts by a column from the address, either way, and says so", async () => {
    as("maintainer");
    const root = await fleet({ sort: "name" });
    expect(rows(root)).toEqual(["m1-air", "m1-mini", "m1-pro", "m2-air", "m2-max", "m3-air", "m3-max", "m3-pro", "m4-max", "m4-pro"]);
    const head = root.querySelector("th[aria-sort]")!;
    expect([text(head), head.getAttribute("aria-sort")]).toEqual(["Machine↑", "ascending"]);
    expect(head.querySelector("a")!.getAttribute("href")).toBe("/fleet?sort=-name");
    expect(rows(await fleet({ sort: "-name" })).slice(0, 3)).toEqual(["m1-pro", "m1-mini", "m1-air"]);
  });

  test("moves between rows with the arrow keys", async () => {
    as("maintainer");
    const root = await fleet();
    const links = [...root.querySelectorAll<HTMLAnchorElement>("tbody tr td:first-child a")];
    links[0].focus();
    await act(async () => links[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.activeElement).toBe(links[1]);
    await act(async () => links[1].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    expect(document.activeElement).toBe(links.at(-1));
  });

  test("heads each chip's Macs with the chip, M1 first, whatever the sort", async () => {
    as("maintainer");
    const every = ["M1", "M2", "M3", "M4"];
    const root = await fleet();
    const table = root.querySelector("table")!;
    expect(chips(table)).toEqual(every);
    expect(chips((await fleet({ sort: "-holder" })).querySelector("table")!)).toEqual(every);
    expect(chips((await fleet({ state: "needs-hands" })).querySelector("table")!)).toEqual(["M1"]);
    expect([...root.querySelectorAll("[aria-labelledby=timeline-title] h3")].map((h) => text(h))).toContain("M1");
  });

  test("a Mac's name opens its job in the side panel, kept in the address", async () => {
    as("maintainer");
    const root = await fleet();
    expect(rowOf(root, "m2-max").querySelector("a")!.getAttribute("href")).toBe("/fleet?mac=m2-max");
  });

  test.each(["map", "globe"])("keeps %s for an empty Fleet and empty filters during playback", async (view) => {
    const page = async (params: Record<string, string>) =>
      renderToString(await FleetPage({ searchParams: Promise.resolve({ view, ...params }) } as never));
    as("maintainer", "empty");
    expect(await page({})).toContain("fleet-globe");
    as("maintainer");
    const html = await page({ history: "1", state: "not-a-state" });
    expect(html).toContain("fleet-globe");
    expect(html).toContain('name="history" value="1"');
  });

  test("empty: says no Mac is enrolled", async () => {
    as("maintainer", "empty");
    const root = await fleet();
    expect(root.querySelector("table")).toBeNull();
    expect(root.textContent).toContain("No Mac is enrolled.");
  });

  test("error: says labd did not answer", async () => {
    as("maintainer", "error");
    expect(byText(await fleet(), "[role=alert] p", "The lab could not answer")).toBeDefined();
  });

  test("loading: says what it waits for", async () => {
    expect((await render(<FleetLoading />)).querySelector("[role=status]")!.textContent).toContain("Asking the lab");
    expect((await render(<MacLoading />)).querySelector("[role=status]")!.textContent).toContain("Asking the lab");
  });

  test.each(["", "0", "true"])("every route is not found with LAB_WEB_FIXTURES=%j", async (value) => {
    vi.stubEnv("LAB_WEB_FIXTURES", value);
    vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", "admin");
    expect(() => FleetLayout({ children: null })).toThrow(NotFound);
    expect(() => MacsLayout({ children: null })).toThrow(NotFound);
    await expect(fleet()).rejects.toBeInstanceOf(NotFound);
    await expect(mac("m2-max")).rejects.toBeInstanceOf(NotFound);
    expect(await takeLease("m4-max", 0)).toMatchObject({ done: false });
    expect(await queueJob("m4-max", { kind: "run", tests: [] })).toMatchObject({ done: false });
  });
});

// A page that is asked again in place, as router.refresh() does: the same
// React tree takes the new answer, so what a button held survives it.
async function asked(page: () => Promise<ReactNode>) {
  let show!: (n: ReactNode) => void;
  function Harness({ first }: { first: ReactNode }) {
    const [n, setN] = useState(first);
    show = setN;
    return n;
  }
  const root = await render(<Harness first={await page()} />);
  return { root, again: async () => act(async () => show(await page())) };
}

describe("the Lease, from the list", () => {
  test("Undo still ends a Lease once the page is asked again and Take has become Renew", async () => {
    as("maintainer");
    const { root, again } = await asked(() => FleetPage({ searchParams: Promise.resolve({}) } as never));
    const row = () => rowOf(root, "m4-max");
    await click(enabled(row(), "Take a Lease on m4-max"));
    await once(() => !!row().querySelector("[role=status]")!.textContent);
    await again();
    expect(enabled(row(), "Renew the Lease on m4-max")).toBeDefined();
    await click(byText(row(), "button", "Undo"));
    await once(() => /has ended/.test(row().querySelector("[role=status]")!.textContent ?? ""));
    expect(row().querySelector("[role=status]")!.textContent).toContain("Your Lease on m4-max has ended.");
    await again();
    expect(text(row().querySelectorAll("td")[4])).toBe("—");
  });

  test.each([
    ["the Live tab", "live", "main"],
    ["an act it refused", "overview", "[aria-labelledby=run-title]"],
  ])("Undo still ends a Lease taken from %s once the screen or form has taken the refusal's place", async (_, tab, where) => {
    as("maintainer");
    const { root, again } = await asked(() => MacPage({ params: Promise.resolve({ name: "m4-max" }), searchParams: Promise.resolve({ tab }) } as never));
    const box = () => root.querySelector(where)!;
    await click(enabled(box(), "Take a Lease on m4-max"));
    await once(() => /You hold m4-max's Lease/.test(box().textContent ?? ""));
    await again();
    if (tab === "live") expect(root.querySelector("#screen-m4-max")).not.toBeNull();
    else expect(enabled(box(), "Run on m4-max")).toBeDefined();
    expect(enabled(box(), "Take a Lease on m4-max")).toBeUndefined();
    await click(byText(box(), "button", "Undo"));
    await once(() => /has ended/.test(box().textContent ?? ""));
    expect(box().textContent).toContain("Your Lease on m4-max has ended.");
  });

  test("a Lease taken with no length asked lasts labd's 4 hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-20T04:10:00Z"));
      as("maintainer");
      expect(await takeLease("m4-max", 0)).toMatchObject({ done: true, said: `You hold m4-max's Lease until ${labdWhen(Date.now() + 4 * 3600_000)}.` });
    } finally {
      vi.useRealTimers();
    }
  });

  test("the Fleet row waits for a second press before a Hard reset", async () => {
    as("admin");
    const row = rowOf(await fleet(), "m4-max");
    await click(enabled(row, "Hard reset m4-max"));
    expect(row.textContent).toContain("m4-max is forced to restart");
    expect(row.textContent).not.toContain("A Hard reset went");
    await click(byText(row, "button", "Hard reset m4-max"));
    await once(() => row.textContent.includes("A Hard reset went"));
    expect(row.textContent).toContain("A Hard reset went to m4-max.");
  });

  test("a row's Hard reset follows its Lease", async () => {
    as("maintainer");
    const reset = async (name: string) => rowOf(await fleet(), name).querySelector<HTMLButtonElement>(`button[aria-label='Hard reset ${name}']`);
    expect((await reset("m2-max"))?.disabled).toBe(false);
    await endLease("m2-max");
    expect(await reset("m2-max")).toBeNull();
    expect(await reset("m4-max")).toBeNull();
    await takeLease("m4-max", 0);
    expect((await reset("m4-max"))?.disabled).toBe(false);
  });

  test("a Maintainer takes a Lease from a row's menu, with Undo", async () => {
    as("maintainer");
    let root = await fleet();
    const menu = rowOf(root, "m4-max");
    await click(enabled(menu, "Take a Lease on m4-max"));
    await once(() => !!menu.querySelector("[role=status]")!.textContent);
    expect(menu.querySelector("[role=status]")!.textContent).toMatch(/You hold m4-max's Lease until/);
    expect(router.refresh).toHaveBeenCalled();
    root = await fleet();
    expect(text(rowOf(root, "m4-max").querySelectorAll("td")[4])).toMatch(/^You until /);
    expect(text(rowOf(root, "m4-max").querySelectorAll("td")[1])).toBe("Leased");
    await click(byText(menu, "button", "Undo"));
    expect(menu.querySelector("[role=status]")!.textContent).toContain("Your Lease on m4-max has ended.");
    root = await fleet();
    expect(text(rowOf(root, "m4-max").querySelectorAll("td")[4])).toBe("—");
  });

  test("renews and ends one's own, asked twice", async () => {
    as("m-team");
    const root = await fleet();
    const row = rowOf(root, "m1-pro");
    await click(enabled(row, "Renew the Lease on m1-pro"));
    await once(() => /runs until/.test(row.textContent ?? ""));
    expect(row.textContent).toContain("Your Lease on m1-pro runs until");
    await click(enabled(row, "End the Lease on m1-pro"));
    expect(row.querySelector("[role=group]")!.textContent).toContain("Release: your Lease on m1-pro ends now");
    await click(byText(row, "button", "End my Lease"));
    expect(row.textContent).toContain("Your Lease on m1-pro has ended.");
    expect(text(rowOf(await fleet(), "m1-pro").querySelectorAll("td")[4])).toBe("—");
  });

  test("a Mac that takes no Lease says why, greyed", async () => {
    as("m-team");
    const row = rowOf(await fleet(), "m2-max");
    const take = [...row.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Take a Lease on m2-max")!;
    expect(take.disabled).toBe(true);
    expect(row.textContent).toMatch(/It takes no Lease now: leased by @ada until/);
  });

  test("a Maintainer ends another person's Lease, asked twice, saying why", async () => {
    as("maintainer");
    const root = await mac("m1-pro");
    await click(enabled(root, "End @grace's Lease on m1-pro"));
    const why = root.querySelector<HTMLInputElement>("[role=group] input")!;
    expect(why).not.toBeNull();
    await click(byText(root, "button", "End their Lease"));
    expect(root.textContent).toContain("@grace's Lease on m1-pro has ended.");
  });
});

describe("the job side panel", () => {
  test("shows the job a Mac runs, its stages, live log and screen", async () => {
    as("maintainer");
    const root = await fleet({ mac: "m2-max" });
    const aside = root.querySelector("aside")!;
    expect(aside.getAttribute("aria-label")).toBe("m2-max: its job and screen");
    expect(text(aside.querySelector("h2"))).toBe("Job 1047 · Boot 6.18.4-aurora7");
    expect(aside.querySelector("[aria-current=step]")).not.toBeNull();
    expect(aside.querySelectorAll("ol[aria-label='Log lines'] li")).toHaveLength(9);
    expect(aside.querySelector("img")!.getAttribute("alt")).toMatch(/^m2-max's screen, kept /);
    expect(rowOf(root, "m2-max").querySelector("a")!.getAttribute("aria-current")).toBe("true");
    expect(byText(aside, "button", "Cancel")).toBeDefined();
    expect(enabled(aside, "Hard reset m2-max")).toBeDefined();
    expect(await axeViolations(root)).toEqual([]);
  });

  test("tells an M team member without the Mac's Lease how its holder watches it", async () => {
    as("m-team");
    const aside = (await fleet({ mac: "m2-max" })).querySelector("aside")!;
    expect(aside.querySelector("img")).toBeNull();
    expect(aside.textContent).toMatch(/m2-max's screen and journal are for @ada, who holds its Lease until/);
    expect(aside.textContent).toContain("@grace needs their own Lease on m2-max for a reset");
  });

  test("tells a Maintainer without a Lease how to take one in place of the screen", async () => {
    as("maintainer");
    const aside = (await fleet({ mac: "m4-max" })).querySelector("aside")!;
    expect(aside.querySelector("img")).toBeNull();
    expect(aside.textContent).toContain("You need your own Lease on m4-max to watch its screen and journal.");
    expect(aside.textContent).toContain("lab lease m4-max");
    expect(enabled(aside, "Take a Lease on m4-max")).toBeDefined();
  });

  test("shows Admin a free Mac's screen", async () => {
    as("admin");
    const aside = (await fleet({ mac: "m4-max" })).querySelector("aside")!;
    expect(aside.querySelector("img")).not.toBeNull();
    expect(enabled(aside, "Hard reset m4-max")).toBeDefined();
  });

  test("shows a Volunteer their Mac's latest job they may read, and its screen, view only", async () => {
    as("volunteer");
    const aside = (await fleet({ mac: "m2-air" })).querySelector("aside")!;
    expect(text(aside.querySelector("h2"))).toMatch(/^Job 1043 /);
    expect(aside.textContent).toContain("View only");
    expect(aside.querySelectorAll("button[aria-label^='Hard reset']")).toHaveLength(0);
  });

  const full = structuredClone((jobs as Job[]).find((j) => j.id === "1047")!);
  const at = (n: number): Job => ({ ...full, events: full.events!.slice(0, n), updated: full.events![n - 1].time });
  const lines = (root: HTMLElement) => [...root.querySelectorAll("ol[aria-label='Log lines'] li span")].map((s) => s.textContent);

  test("follows the job as labd answers again, and keeps its log through a stale answer", async () => {
    as("maintainer");
    const base = await inspect("m2-max", "1047");
    let show!: (job: Job) => void;
    function Harness() {
      const [job, setJob] = useState(at(4));
      show = setJob;
      return <Inspector inspected={{ ...base, job: { job, acts: base.job!.acts } }} close="/fleet" />;
    }
    const root = await render(<Harness />);
    expect(lines(root)).toEqual(full.events!.slice(0, 4).map((e) => e.msg));
    await act(async () => show(at(7)));
    expect(lines(root)).toHaveLength(7);
    // An answer from before the stream came back arrives late.
    await act(async () => show(at(5)));
    expect(lines(root)).toHaveLength(7);
    await act(async () => show(at(9)));
    expect(lines(root)).toEqual(full.events!.map((e) => e.msg));
  });

  test("asks labd again every minute, on the stream's events and when the stream comes back", async () => {
    as("maintainer");
    const base = await inspect("m2-max", "1047");
    vi.useFakeTimers();
    try {
      let on!: { event(kind: string, data: string): void; reconnected(): void };
      const source = { subscribe: (h: typeof on) => ((on = h), () => {}) };
      await render(<Inspector inspected={base} close="/fleet" source={source} />);
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(router.refresh).toHaveBeenCalledTimes(1);
      await act(async () => on.event("device", "{}"));
      await act(async () => vi.advanceTimersByTime(1000));
      expect(router.refresh).toHaveBeenCalledTimes(2);
      await act(async () => on.reconnected());
      await act(async () => vi.advanceTimersByTime(1000));
      expect(router.refresh).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the charts", () => {
  const history = (values: number[], other: number[] = []) => <LatencyChart latency={{
    from: latency.from, to: latency.to,
    macs: [{ name: "other", samples: other.map(seconds => ({ seconds, job: "other", time: latency.from })) }, ...(values.length ? [{ name: "chosen", samples: values.map((seconds, i) => ({
      seconds, job: String(i), time: new Date(Date.parse(latency.from) + i * 60000).toISOString(),
    })) }] : [])],
  }} />;

  test("a live refresh keeps the chosen Mac and updates its figures in whole seconds", async () => {
    const page = await mount(history([34, 35]));
    const row = enabled(page.container, /chosen/)!;
    expect(text(row.querySelector(".sr-only"))).toContain("median 35 s");
    await click(row);
    expect(text(page.container.querySelector("dl"))).toContain("35 s");
    await page.rerender(history([34, 35, 20]));
    expect(text(page.container.querySelector("h3"))).toBe("chosen");
    const facts = page.container.querySelectorAll("dd");
    expect([...facts].map(text)).toEqual(["34 s", "23 s to 35 s", expect.stringContaining("20 s"), expect.stringContaining("35 s"), "3"]);
    expect(text(page.container)).not.toMatch(/\d+\.\d+ s/);
    page.unmount();
  });

  test("a focused row follows fresh boots too", async () => {
    const page = await mount(history([34, 35]));
    await act(async () => enabled(page.container, /chosen/)!.focus());
    await page.rerender(history([34, 35, 36]));
    expect(text(page.container.querySelector("p.font-mono"))).toContain("latest 36 s");
    page.unmount();
  });

  test("a Mac leaving on refresh returns to every Mac and stays there when it rejoins", async () => {
    const page = await mount(history([30]));
    await click(enabled(page.container, /chosen/));
    expect(document.activeElement?.textContent).toContain("Every Mac");
    await page.rerender(history([]));
    expect(document.activeElement).toBe(page.container.querySelector("h2"));
    expect(text(page.container.querySelector("ul"))).toContain("other");
    await page.rerender(history([32]));
    expect(enabled(page.container, /chosen, median/)).toBeDefined();
    page.unmount();
  });

  test("a Mac leaving does not take focus from another control", async () => {
    const page = await mount(history([30]));
    await click(enabled(page.container, /chosen/));
    const table = enabled(page.container, /^Table$/)!;
    table.focus();
    await page.rerender(history([]));
    expect(document.activeElement).toBe(table);
    page.unmount();
  });

  test.each([
    { boots: [493, 29, 30], other: [], dots: ["72.5%", "75%"], marks: 1, gutter: "" },
    { boots: [493, 29, 30, 500], other: [30], dots: ["72.5%", "75%"], marks: 1, gutter: "500 s →" },
    { boots: [28, 29, 30], other: [], dots: ["70%", "72.5%", "75%"], marks: 0, gutter: "" },
  ])("under five boots, only boots within the scale get dots for $boots", async ({ boots, other, dots, marks, gutter }) => {
    const root = await render(history(boots, other));
    const row = enabled(root, /chosen/)!;
    expect([...root.querySelectorAll("svg text")].map(text).at(-1)).toBe("40 s");
    expect([...row.querySelectorAll("circle")].map(dot => dot.getAttribute("cx")).sort()).toEqual(dots);
    expect(row.querySelectorAll("svg path")).toHaveLength(marks);
    expect(text(row.querySelector("svg + span"))).toBe(gutter);
    expect(text(root)).toContain("Past the last tick");
  });

  test("a five-boot band continues past the last tick even when the latest boot fits", async () => {
    const root = await render(history([493, 29, 30, 31, 32]));
    const row = enabled(root, /chosen/)!;
    expect(text(row)).toContain("middle 80% 29 s to 309 s");
    expect(row.querySelector("svg path")).not.toBeNull();
    expect([...root.querySelectorAll("svg text")].map(text)).toEqual(["0", "10", "20", "30", "40 s"]);
  });

  test("serve no style attribute, which the production policy refuses", () => {
    expect(renderToString(<LatencyChart latency={latency as BootLatency} />)).not.toMatch(/\sstyle="/);
  });

  function measureAxis(width: () => number) {
    const bounds = vi.spyOn(SVGSVGElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => new DOMRect(0, 0, width(), 36));
    Object.defineProperty(SVGElement.prototype, "getComputedTextLength", { configurable: true, value: () => 3 });
    return () => {
      bounds.mockRestore();
      Reflect.deleteProperty(SVGElement.prototype, "getComputedTextLength");
    };
  }

  describe("24 hours in 320 px", () => {
    beforeEach(() => measureAxis(() => 320));

    async function track(parts: [TimelineState, number, number][]) {
      const at = (minute: number) => new Date(Date.UTC(2026, 11, 21) + minute * 60_000).toISOString();
      const intervals = parts.map(([state, start, end]) => ({ state, start: at(start), end: at(end) }));
      const timeline = { from: at(0), to: at(1440), macs: [{ name: "m1-mini", intervals }] };
      const root = await render(<TimelineChart timeline={timeline} />);
      const svg = root.querySelector("svg[role=group]")!;
      const paint = [...svg.querySelectorAll("rect")].filter(r => r.getAttribute("fill") !== "transparent");
      return { root, svg, paint };
    }

    test("three minutes busy in every ten keep their share of four hours under one contour", async () => {
      const parts: [TimelineState, number, number][] = [];
      for (let t = 0; t < 240; t += 10) parts.push(["busy", t, t + 3], ["idle", t + 3, t + 10]);
      const { paint, svg } = await track(parts);
      expect(paint.filter(r => r.getAttribute("stroke") === "var(--status-idle)")).toHaveLength(1);
      expect(paint.slice(1)).toHaveLength(24);
      paint.slice(1).forEach((r, i) => {
        expect(r.getAttribute("fill")).toBe("var(--status-leased)");
        expect(Number(r.getAttribute("x"))).toBe(i * 10);
        expect(Number(r.getAttribute("width"))).toBe(3);
      });
      expect(svg.querySelectorAll("rect[tabindex='0'] title")).toHaveLength(48);
    });

    test("one minute of Needs hands shows above both busy stretches and keeps its times", async () => {
      const { paint, root, svg } = await track([["busy", 0, 60], ["needs_hands", 60, 61], ["busy", 61, 120]]);
      expect(paint.at(-1)!.getAttribute("fill")).toBe("var(--status-needs-hands)");
      expect(Number(paint.at(-1)!.getAttribute("width"))).toBe(4.5);
      const mark = svg.querySelectorAll("rect[tabindex='0']")[1];
      expect(mark.getAttribute("width")).toBe("1");
      expect(text(mark.querySelector("title"))).toBe("m1-mini: Needs hands from Dec 21, 11:00 to Dec 21, 11:01");
      await click(enabled(root, "Table"));
      expect(macRows(root)[1].textContent).toContain("Needs handsDec 21, 11:00Dec 21, 11:01");
    });

    test("neighbouring minute marks paint in severity order and focus in time order", async () => {
      const { paint, svg } = await track([
        ["idle", 0, 59], ["needs_hands", 59, 60], ["recovering", 60, 61], ["busy", 61, 62], ["idle", 62, 1440],
      ]);
      expect(paint.slice(1).map(r => r.getAttribute("fill"))).toEqual([
        "var(--status-leased)", "var(--status-recovering)", "var(--status-needs-hands)",
      ]);
      expect(paint.slice(1).map(r => Number(r.getAttribute("width")))).toEqual([4.5, 4.5, 4.5]);
      expect([...svg.querySelectorAll("rect[tabindex='0']")].map(r => r.getAttribute("x"))).toEqual(["0", "59", "60", "61", "62"]);
    });

    test("six seconds of silence cannot put busy over a minute of Needs hands", async () => {
      const { paint, root } = await track([["needs_hands", 60, 61], ["busy", 61.1, 120]]);
      expect(paint.at(-1)!.getAttribute("fill")).toBe("var(--status-needs-hands)");
      await click(enabled(root, "Table"));
      expect(macRows(root)).toHaveLength(5);
    });

    test("a minute of idle between gaps still has a wash", async () => {
      const { paint } = await track([["idle", 60, 61]]);
      expect(paint).toHaveLength(1);
      expect(paint[0].getAttribute("fill")).toBe("var(--status-idle)");
    });

    test("a wide gap stays clear up to both edges", async () => {
      const { paint } = await track([["idle", 0, 59], ["busy", 59, 60], ["recovering", 120, 121], ["idle", 121, 180]]);
      expect(paint.filter(r => r.getAttribute("stroke") === "var(--status-idle)")).toHaveLength(2);
      for (const r of paint) {
        const x = Number(r.getAttribute("x"));
        const w = Number(r.getAttribute("width"));
        const edge = r.getAttribute("stroke") === "var(--status-idle)" ? 2.25 : 0;
        expect(x + w + edge <= 60 || x - edge >= 120).toBe(true);
        expect(w).toBeGreaterThanOrEqual(4.5);
      }
    });

    test("a day idle keeps its mint wash and contour", async () => {
      const { paint } = await track([["idle", 0, 1440]]);
      expect(paint).toHaveLength(1);
      expect(paint[0].getAttribute("fill-opacity")).toBe("0.3");
      expect(paint[0].getAttribute("stroke")).toBe("var(--status-idle)");
    });
  });

  test("returning from Table fits the new track before any resize notification", async ({ onTestFinished }) => {
    let width = 120;
    onTestFinished(measureAxis(() => width));
    const timeline = {
      from: "2026-12-21T13:42:00+10:00", to: "2026-12-22T13:42:00+10:00",
      macs: [{ name: "m1-mini", intervals: [] }],
    };
    const root = await render(<TimelineChart timeline={timeline} />);
    expect(byText(root, "text", "12:00")).toBeDefined();
    await click(enabled(root, "Table"));
    width = 36;
    await click(enabled(root, "Chart"));
    expect([...root.querySelectorAll("svg text")].map(text)).toEqual(["18:00", "00:00", "Dec 22", "06:00", "now"]);
  });

  test.each([
    ["13:42", ["18:00", "00:00", "Dec 22", "06:00", "now"], [258, 618, 978]],
    ["00:00", ["00:00", "Dec 21", "12:00", "18:00", "now"], [0, 720, 1080]],
    ["05:57", ["06:00", "12:00", "18:00", "00:00", "Dec 22", "now"], [3, 363, 723, 1083]],
    ["06:03", ["12:00", "18:00", "00:00", "Dec 22", "now"], [357, 717, 1077]],
  ] as const)("the last 24 hours ending at %s in Brisbane", async (clock, labels, minutes) => {
    const from = `2026-12-21T${clock}:00+10:00`;
    const to = `2026-12-22T${clock}:00+10:00`;
    const root = await render(<TimelineChart timeline={{ from, to, macs: [{ name: "m1-mini", intervals: [] }] }} />);
    expect(text(root)).toContain(`Last 24 hours, Dec 21, ${clock} to Dec 22, ${clock}`);
    expect([...root.querySelectorAll("svg text")].map(text)).toEqual(labels);
    expect([...root.querySelectorAll("li line")].map(line => Number(line.getAttribute("x1")))).toEqual(minutes);
    const groups = root.querySelectorAll("svg g");
    expect(groups).toHaveLength(minutes.length);
    groups.forEach((group, i) => {
      expect(group.getAttribute("text-anchor")).toBe(minutes[i] <= 3 ? "start" : "middle");
      for (const label of group.querySelectorAll("text")) {
        expect(parseFloat(label.getAttribute("x")!)).toBeCloseTo(minutes[i] / 14.4, 8);
      }
    });
  });

  test("a midnight start fits all four ticks once the date clears the next clock", () => {
    const from = Date.parse("2026-12-21T00:00:00+10:00");
    const ticks = timelineTicks(from, from + 86_400_000, 40);
    expect(ticks.map(tick => tick.clock)).toEqual(["00:00", "06:00", "12:00", "18:00"]);
    expect(ticks.map(tick => (tick.t - from) / 60_000)).toEqual([0, 360, 720, 1080]);
  });

  test("a wide track keeps noon at its real position before 13:42", () => {
    const from = Date.parse("2026-12-21T13:42:00+10:00");
    const ticks = timelineTicks(from, from + 86_400_000, 120);
    expect(ticks.map(tick => tick.clock)).toEqual(["18:00", "00:00", "06:00", "12:00"]);
    expect(ticks.map(tick => tick.x)).toEqual([21.5, 51.5, 81.5, 111.5]);
  });

  test("clock labels fit at every minute, including midnight at the left edge", () => {
    const start = Date.parse("2026-12-21T00:00:00+10:00");
    for (const width of [24, 30, 36, 38, 64, 120]) {
      for (let minute = 0; minute < 1440; minute++) {
        const from = start + minute * 60_000;
        const ticks = timelineTicks(from, from + 86_400_000, width);
        if (minute === 0) expect(ticks[0].date).toBe("Dec 21");
        let right = -1;
        for (const tick of ticks) {
          const size = Math.max(tick.clock.length, tick.date.length);
          expect(tick.x).toBeCloseTo((tick.t - from) * width / 86_400_000, 8);
          expect(tick.anchor).toBe(tick.x < size / 2 ? "start" : "middle");
          const left = tick.anchor === "start" ? tick.x : tick.x - size / 2;
          expect(left).toBeGreaterThanOrEqual(right + 1);
          right = left + size;
        }
        expect(right + 1).toBeLessThanOrEqual(width - "now".length);
      }
    }
  });

  test("a busy interval across midnight names both days", async () => {
    as("maintainer");
    const root = await fleet();
    const rect = root.querySelector("rect[aria-label^='m1-pro: Busy']")!;
    const words = "m1-pro: Busy from Dec 18, 22:42 to Dec 19, 01:12";
    expect(rect.getAttribute("aria-label")).toBe(words);
    expect(text(rect.querySelector("title"))).toBe(words);
  });

  test("a focused interval is said under the tracks too", async () => {
    as("maintainer");
    const root = await fleet();
    const rect = root.querySelector<SVGRectElement>("rect[aria-label^='m1-mini: Needs hands']")!;
    await act(async () => rect.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
    expect(text(root.querySelector("[aria-labelledby=timeline-title] p.font-mono"))).toBe("m1-mini: Needs hands from Dec 18, 21:42 to now");
  });

  test("a large fleet keeps the hung boot, sparse boots and full names in both views", async () => {
    as("m-team");
    const root = await fleet();
    const panel = root.querySelector("[aria-labelledby=latency-title]")!;
    const name = "macbook-pro-14-m3-max-nov-2023";
    expect(panel.querySelectorAll("li li")).toHaveLength(23);
    expect(root.querySelectorAll("[aria-labelledby=timeline-title] li svg[role=group]")).toHaveLength(23);
    expect(text(panel)).toContain("No boots");
    const row = enabled(panel, /macbook-pro-14-m3-max-nov-2023/)!;
    expect(text(row.querySelector(".sr-only"))).toContain("slowest 493 s");
    expect(text(row.querySelector("svg + span"))).toContain("493 s");
    expect(enabled(panel, /macbook-air-13-m2-jul-2022/)!.querySelectorAll("circle")).toHaveLength(2);
    await act(async () => row.focus());
    expect(text(panel.querySelector("p.font-mono"))).toContain("1500 boots");
    await click(row);
    expect(panel.querySelector("[aria-expanded=true]")).not.toBeNull();
    expect(panel.querySelector("[role=figure]")?.getAttribute("aria-label")).toContain(name);
    await click(enabled(panel, /Every Mac/));
    expect(document.activeElement?.textContent).toContain(name);
    await click(enabled(panel, "Table"));
    expect(macRows(panel)).toHaveLength(23);
    await click(enabled(panel, name));
    const boots = () => panel.querySelectorAll("tbody tr");
    expect(boots()).toHaveLength(50);
    expect(text(boots()[0])).toContain("493 s");
    await click(enabled(panel, /more boots/));
    expect(boots()).toHaveLength(100);
  });

  test("draw boot latency and the fleet timeline for M team, each with its table", async () => {
    as("m-team");
    const root = await fleet();
    expect(root.querySelector("#latency-title")).not.toBeNull();
    expect(root.querySelector("#timeline-title")).not.toBeNull();
    await click(enabled(root.querySelector("[aria-labelledby=latency-title]")!, "Table"));
    const latency = root.querySelector("[aria-labelledby=latency-title] table")!;
    const panel = root.querySelector("[aria-labelledby=latency-title]")!;
    expect(macRows(latency)).toHaveLength(23);
    let count = 0;
    for (const name of ["m1-mini", "m1-pro", "m2-max", "m2-air", "m3-pro", "m4-max"]) {
      await click(enabled(panel, name));
      const boots = panel.querySelectorAll("tbody tr");
      count += boots.length;
      expect(cells(boots[0])).toMatch(/^Dec \d+, \d\d:\d\d [\d.]+ s \d+$/);
      await click(enabled(panel, /Every Mac/));
    }
    expect(count).toBe(42);
    await click(enabled(root.querySelector("[aria-labelledby=timeline-title]")!, "Table"));
    const intervals = root.querySelector("[aria-labelledby=timeline-title] table")!;
    const said = [...intervals.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => text(c)));
    expect(said).toContainEqual(["m4-max", "Unknown", "Dec 18, 16:42", "Dec 18, 18:42"]);
    expect(said).toContainEqual(["m1-pro", "Busy", "Dec 18, 22:42", "Dec 19, 01:12"]);
    expect(said).toContainEqual(["m1-mini", "Needs hands", "Dec 18, 21:42", "now"]);
    expect(await axeViolations(root)).toEqual([]);
  });

  test("every interval says itself on focus and hover", async () => {
    as("maintainer");
    const root = await fleet();
    const rect = root.querySelector("rect[aria-label^='m1-mini: Needs hands']")!;
    expect(rect.getAttribute("tabindex")).toBe("0");
    expect(rect.getAttribute("aria-label")).toBe("m1-mini: Needs hands from Dec 18, 21:42 to now");
    expect(rect.querySelector("title")!.textContent).toBe("m1-mini: Needs hands from Dec 18, 21:42 to now");
  });
});

describe("a Mac's page", () => {
  test("refuses a Maintainer without a Lease the fenced acts, with the way to take one", async () => {
    as("maintainer");
    const root = await mac("m4-max");
    const run = root.querySelector("[aria-labelledby=run-title]")!;
    expect(run.textContent).toContain("@ada needs their own Lease on m4-max for jobs: `lab lease m4-max`");
    expect(enabled(run, "Take a Lease on m4-max")).toBeDefined();
    expect(enabled(run, "Run on m4-max")).toBeUndefined();
    expect(root.querySelector("[aria-labelledby=reset-title]")!.textContent).toContain("for a reset: `lab lease m4-max`");
    expect(await axeViolations(root)).toEqual([]);
  });

  test("lets Admin act on a free Mac without a Lease", async () => {
    as("admin");
    const root = await mac("m4-max");
    for (const label of ["Run on m4-max", "Boot a kernel once on m4-max", "Hard reset m4-max"]) expect(enabled(root, label), label).toBeDefined();
  });

  test("refuses Admin on a Volunteer's Mac outside its window, and under another person's Lease", async () => {
    as("admin");
    expect((await mac("m1-air")).textContent).toContain("m1-air's Availability window is closed: Admin acts on a Volunteer's Mac only inside it");
    expect((await mac("m1-pro")).textContent).toContain("m1-pro is leased by @grace until");
  });

  test("asks twice before a Hard reset, naming the Mac", async () => {
    as("admin");
    const root = await mac("m4-max");
    const reset = root.querySelector("[aria-labelledby=reset-title]")!;
    await click(enabled(reset, "Hard reset m4-max"));
    const ask = reset.querySelector("[role=group]")!;
    expect(ask.getAttribute("aria-label")).toBe("Confirm: Hard reset m4-max");
    expect(ask.textContent).toContain("Hard reset: m4-max is forced to restart now, whatever it is doing");
    expect(document.activeElement?.textContent).toBe("Hard reset m4-max");
    await act(async () => ask.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(reset.querySelector("[role=group]")).toBeNull();
    await click(enabled(reset, "Hard reset m4-max"));
    await click(byText(reset, "button", "Hard reset m4-max"));
    expect(reset.textContent).toContain("A Hard reset went to m4-max.");
  });

  test("queues a job under one's own Lease, with Undo while it waits", async () => {
    as("m-team");
    const root = await mac("m1-pro");
    const run = root.querySelector("[aria-labelledby=run-title]")!;
    await click(enabled(run, "Run on m1-pro"));
    expect(run.textContent).toContain("Job 1060 is queued on m1-pro.");
    await click(byText(run, "button", "Undo"));
    expect(run.textContent).toContain("Job 1060 is canceled.");
  });

  test("a boot needs its kernel, said in place", async () => {
    as("m-team");
    const root = await mac("m1-pro");
    const boot = root.querySelector("[aria-labelledby=boot-title]")!;
    await click(enabled(boot, "Boot a kernel once on m1-pro"));
    expect(boot.textContent).toContain("Say which kernel to boot.");
  });

  test("offers a Proving reset only to a Maintainer, for a Mac with no Sighting", async () => {
    as("admin");
    expect((await mac("m1-mini")).querySelector("[aria-labelledby=prove-title]")).not.toBeNull();
    as("m-team");
    expect((await mac("m1-mini")).querySelector("[aria-labelledby=prove-title]")).toBeNull();
  });

  test("shows a Maintainer's marks to a Maintainer, Admin's window to Admin", async () => {
    as("maintainer");
    let root = await mac("m2-air");
    expect(enabled(root, "Mark m2-air's handle")).toBeDefined();
    expect(enabled(root, "Take m2-air's Counted mark away")).toBeDefined();
    expect(root.querySelector("[role=radiogroup][aria-label=Availability]")).toBeNull();
    as("admin");
    root = await mac("m1-air");
    expect(root.querySelector("[role=radiogroup][aria-label=Availability]")).not.toBeNull();
    as("m-team");
    root = await mac("m2-air");
    expect(root.querySelector("#marks-title")).toBeNull();
  });

  test("Live: the screen and journal under one's own Lease, else how to take one", async () => {
    as("m-team");
    const root = await mac("m1-pro", "live");
    expect(root.querySelector("img")).not.toBeNull();
    expect(root.textContent).toContain("gpu-smoke: frame 2400 of 2400");
    expect(enabled(root, "Hard reset m1-pro")).toBeDefined();
    expect(await axeViolations(root)).toEqual([]);
  });

  test("Live: in place of the screen, how to take a Lease", async () => {
    as("m-team");
    const root = await mac("m4-max", "live");
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain("You need your own Lease on m4-max to watch its screen and journal.");
    expect(await axeViolations(root)).toEqual([]);
  });

  test("Admin changes a Volunteer's window for the enrollment the page showed", async () => {
    as("admin");
    const body = { mode: "custom", day: ["mon", "tue"], from: "09:00", to: "17:00" };
    expect(await changeWindow("m1-air", "d-old", body)).toMatchObject({ refused: expect.stringContaining("enrolled again") });
    expect(await changeWindow("m1-air", "d-m1-air", body)).toEqual({ done: true });
    const root = await mac("m1-air");
    expect(root.textContent).toContain("Mon, Tue 09:00-17:00");
  });

  test("Records: the Audit log for Maintainers, not for M team", async () => {
    as("maintainer");
    expect((await mac("m4-max", "records")).querySelector("#audit-title")).not.toBeNull();
    as("m-team");
    const root = await mac("m4-max", "records");
    expect(root.querySelector("#audit-title")).toBeNull();
    expect(root.querySelector("#leases-title")).not.toBeNull();
  });

  test("shows a Volunteer their own Mac: its Lease, view-only Live and its records, and no action", async () => {
    as("volunteer");
    let root = await mac("m2-air");
    expect(root.textContent).toMatch(/Leased by @ravi until \w{3} \d\d:\d\d AEST\./);
    expect(root.querySelector("#actions-title")).toBeNull();
    expect(root.querySelectorAll("button")).toHaveLength(0);
    root = await mac("m2-air", "live");
    expect(root.textContent).toContain("View only");
    root = await mac("m2-air", "records");
    expect(root.querySelector("#audit-title")).not.toBeNull();
    await expect(mac("m1-pro")).rejects.toBeInstanceOf(NotFound);
  });

  test("is not found for one with no role, and asks a signed-out viewer to sign in", async () => {
    as("no-role");
    await expect(mac("m2-max")).rejects.toBeInstanceOf(NotFound);
    as("signed-out");
    expect((await mac("m2-max")).textContent).toContain("Sign in to see this page");
  });

  test("a Lease ended from the page frees the Mac for others", async () => {
    as("m-team");
    expect(await endLease("m1-pro")).toMatchObject({ done: true });
    as("maintainer");
    const root = await mac("m1-pro");
    expect(root.textContent).toContain("Nobody holds its Lease.");
    expect(root.querySelector("[aria-labelledby=run-title]")!.textContent).toContain("@ada needs their own Lease on m1-pro for jobs");
  });
});
