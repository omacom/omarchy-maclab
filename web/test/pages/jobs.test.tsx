// @vitest-environment jsdom

import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import JobPage from "@/app/(lab)/jobs/[id]/page";
import JobLoading from "@/app/(lab)/jobs/[id]/loading";
import JobsLoading from "@/app/(lab)/jobs/loading";
import { cancelJob, retryJob } from "@/app/(lab)/jobs/[id]/actions";
import { forget } from "@/app/(lab)/jobs/fixtures";
import JobsPage from "@/app/(lab)/jobs/page";
import { JobView } from "@/components/jobs/job-view";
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
});
afterEach(() => vi.unstubAllEnvs());

const list = async (params: Record<string, string> = {}) =>
  render(await JobsPage({ searchParams: Promise.resolve(params) } as never));
const page = async (id: string) => render(await JobPage({ params: Promise.resolve({ id }) } as never));
const rows = (root: HTMLElement) => [...root.querySelectorAll("tbody tr")].map((r) => r.querySelector("a")!.textContent);

describe("Jobs", () => {
  test.each(["maintainer", "admin"])("lists every job for %s, newest first", async (viewer) => {
    as(viewer);
    const root = await list();
    expect(rows(root)).toEqual(["1046", "1047", "1045", "1044", "1043", "1042", "1041", "1040", "1039"]);
    expect(root.textContent).toContain("9 shown");
    expect(await axeViolations(root)).toEqual([]);
  });

  test("lists for M team every job but a Compare not published, as labd scopes it", async () => {
    as("m-team");
    const root = await list();
    expect(rows(root)).toEqual(["1046", "1047", "1045", "1044", "1043", "1042", "1041", "1039"]);
    expect(root.textContent).toContain("8 shown");
  });

  test("filters by Mac, state, kind and person from the address, and its pickers say so", async () => {
    as("maintainer");
    const root = await list({ mac: "m1-pro", state: "done", by: "grace" });
    expect(rows(root)).toEqual(["1042"]);
    expect(root.textContent).toContain("1 of 3 shown");
    const value = (name: string) => root.querySelector<HTMLSelectElement>(`select[name=${name}]`)!.value;
    expect([value("mac"), value("state"), value("kind"), value("by"), value("sort")]).toEqual(["m1-pro", "done", "", "grace", "asked"]);
  });

  test("offers every Mac while one is chosen", async () => {
    as("maintainer");
    const root = await list({ mac: "m1-pro" });
    const macs = [...root.querySelectorAll<HTMLOptionElement>("select[name=mac] option")].map((o) => o.value);
    expect(macs).toEqual(["", "m1-pro", "m2-air", "m2-max", "m3-pro"]);
  });

  test("a changed filter asks for its address, leaving out what is not filtered", async () => {
    as("maintainer");
    const root = await list();
    const kind = root.querySelector<HTMLSelectElement>("select[name=kind]")!;
    kind.value = "compare";
    await act(async () => kind.dispatchEvent(new Event("change", { bubbles: true })));
    expect(router.push).toHaveBeenCalledWith("/jobs?kind=compare");
  });

  test("says when no job fits", async () => {
    as("maintainer");
    expect((await list({ kind: "crash" })).textContent).toContain("No job fits these filters.");
  });

  test("moves between rows with the arrow keys", async () => {
    as("maintainer");
    const root = await list();
    const links = [...root.querySelectorAll<HTMLAnchorElement>("tbody tr a:first-of-type")].filter((a) => /^\d+$/.test(a.textContent!));
    links[0].focus();
    await act(async () => links[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.activeElement).toBe(links[1]);
    await act(async () => links[1].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    expect(document.activeElement).toBe(links.at(-1));
  });

  test.each(["volunteer", "no-role"])("is not found for %s, as labd answers", async (viewer) => {
    as(viewer);
    await expect(list()).rejects.toBeInstanceOf(NotFound);
  });

  test("asks a signed-out viewer to sign in", async () => {
    as("signed-out");
    expect((await list()).textContent).toContain("Sign in to see this page");
  });

  test("empty: says no job has run", async () => {
    as("maintainer", "empty");
    const root = await list();
    expect(root.querySelector("table")).toBeNull();
    expect(root.textContent).toContain("No job has run yet.");
  });

  test("error: says labd did not answer", async () => {
    as("maintainer", "error");
    expect(byText(await list(), "[role=alert] p", "The lab could not answer")).toBeDefined();
  });

  test("loading: says what it waits for", async () => {
    expect((await render(<JobsLoading />)).querySelector("[role=status]")!.textContent).toContain("Asking the lab");
    expect((await render(<JobLoading />)).querySelector("[role=status]")!.textContent).toContain("Asking the lab");
  });
});

describe("a job's page", () => {
  test("shows a job's state, Mac, who asked, its Lease, log, what it found and files", async () => {
    as("maintainer");
    const root = await page("1045");
    const text = root.textContent!;
    for (const want of ["Job 1045", "Passed", "m2-max", "@ada", "Ran under a Lease", "Booted in", "omarchy-m-test 0.9.2", "212 pass", "published", "journal.txt", "omt/report.json"]) {
      expect(text).toContain(want);
    }
    expect(root.querySelector('a[href="/relay/api/jobs/1045/files/omt/report.json"]')).not.toBeNull();
    expect(root.querySelectorAll("ol[aria-label='Log lines'] li")).toHaveLength(9);
    expect(await axeViolations(root)).toEqual([]);
  });

  test("shows what a panicked job's kernel did, without its warnings", async () => {
    as("maintainer");
    const text = (await page("1044")).textContent!;
    expect(text).toContain("Kernel panic - not syncing");
    expect(text).toContain("Hard reset after 115 s");
    expect(text).toContain("apple-dart 382f00000.iommu: DART fault");
    expect(text).not.toContain("WARNING: CPU: 3");
  });

  test("Cancel is asked twice, then cancels", async () => {
    as("maintainer");
    const root = await page("1047");
    expect(byText(root, "button", "Retry")).toBeUndefined();
    await click(byText(root, "button", "Cancel"));
    expect(root.textContent).toContain("Cancel job 1047 on m2-max? It stops, and a Mac it booted returns to its Known-good kernel.");
    expect(document.activeElement).toBe(byText(root, "button", "Cancel job 1047"));
    await click(byText(root, "button", "Keep it running"));
    expect(root.textContent).not.toContain("Cancel job 1047 on");
    expect(document.activeElement).toBe(byText(root, "button", "Cancel"));
    await click(byText(root, "button", "Cancel"));
    const group = root.querySelector("[role=group]")!;
    await act(async () => group.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(root.querySelector("[role=group]")).toBeNull();
    expect(document.activeElement).toBe(byText(root, "button", "Cancel"));
    await click(byText(root, "button", "Cancel"));
    await click(byText(root, "button", "Cancel job 1047"));
    expect(root.querySelector("[role=status] p")!.textContent).toContain("Job 1047 is canceled.");
    expect(router.refresh).toHaveBeenCalled();
    // labd answers the job canceled from then on.
    const again = await page("1047");
    expect(again.textContent).toContain("Canceled");
    expect(byText(again, "button", "Cancel")).toBeUndefined();
  });

  test("Retry queues the job again and offers Undo", async () => {
    as("m-team");
    const root = await page("1042");
    await click(byText(root, "button", "Retry"));
    const said = () => root.querySelector("[role=status] p")!.textContent!;
    expect(said()).toMatch(/Job (\d+) is queued\./);
    const again = /Job (\d+)/.exec(said())![1];
    expect(root.querySelector(`a[href="/jobs/${again}"]`)).not.toBeNull();
    await click(byText(root, "button", "Undo"));
    expect(said()).toContain(`Job ${again} is canceled.`);
    expect(byText(root, "button", "Undo")).toBeUndefined();
  });

  test("the job Retry queued has its page, and a new id each time", async () => {
    as("m-team");
    const root = await page("1042");
    await click(byText(root, "button", "Retry"));
    const first = /Job (\d+)/.exec(root.querySelector("[role=status] p")!.textContent!)![1];
    const queued = await page(first);
    expect(queued.querySelector("h1")!.textContent).toBe(`Job ${first}`);
    expect(queued.textContent).toContain("queued");
    expect(byText(queued, "button", "Cancel")).toBeDefined();
    await click(byText(root, "button", "Undo"));
    const again = await page("1042");
    await click(byText(again, "button", "Retry"));
    const second = /Job (\d+)/.exec(again.querySelector("[role=status] p")!.textContent!)![1];
    expect(second).not.toBe(first);
  });

  test("a retry of a retry has its page too, and a job reads the same on each refresh", async () => {
    as("maintainer");
    const root = await page("1045");
    await click(byText(root, "button", "Retry"));
    const first = /Job (\d+)/.exec(root.querySelector("[role=status] p")!.textContent!)![1];
    const queued = await page(first);
    const asked = queued.textContent;
    await click(byText(queued, "button", "Cancel"));
    await click(byText(queued, "button", `Cancel job ${first}`));
    const canceled = await page(first);
    expect((await page(first)).textContent).toBe(canceled.textContent);
    await click(byText(canceled, "button", "Retry"));
    const second = /Job (\d+)/.exec(canceled.querySelector("[role=status] p")!.textContent!)![1];
    expect((await page(second)).querySelector("h1")!.textContent).toBe(`Job ${second}`);
    expect(rows(await list()).slice(0, 2)).toEqual([second, first]);
    expect(asked).toContain(`Job ${first}`);
  });

  test("Undo goes after five seconds, but not while it is hovered or focused", async () => {
    as("m-team");
    const root = await page("1042");
    vi.useFakeTimers();
    try {
      await click(byText(root, "button", "Retry"));
      const toast = root.querySelector("[role=status] p")!;
      await act(async () => toast.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(byText(root, "button", "Undo")).toBeDefined();
      await act(async () => toast.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
      // The hover held the time it had left, and did not give it more.
      await act(async () => vi.advanceTimersByTime(4_900));
      expect(byText(root, "button", "Undo")).toBeDefined();
      await act(async () => byText(root, "button", "Undo")!.focus());
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(byText(root, "button", "Undo")).toBeDefined();
      await act(async () => (document.activeElement as HTMLElement).blur());
      await act(async () => vi.advanceTimersByTime(200));
      expect(byText(root, "button", "Undo")).toBeUndefined();
      expect(toast.querySelector("a")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    ["m-team", "1047", [], "another's running job"],
    ["m-team", "1046", ["Cancel"], "their own queued job"],
    ["m-team", "1042", ["Retry"], "their own job under their Lease"],
    ["m-team", "1043", [], "their job on a Mac they no longer lease"],
    ["maintainer", "1045", ["Retry"], "a finished job"],
    ["maintainer", "1039", [], "a Performance run"],
    ["volunteer", "1043", [], "a job on their Mac"],
  ])("as %s, job %s offers %j: %s", async (viewer, id, want) => {
    as(viewer);
    const root = await page(id);
    const offered = ["Cancel", "Retry"].filter((b) => byText(root, "button", b));
    expect(offered).toEqual(want);
  });

  test.each([
    ["volunteer", "1045"],
    ["no-role", "1045"],
    ["m-team", "1040"],
    ["maintainer", "9999"],
  ])("as %s, job %s is not found", async (viewer, id) => {
    as(viewer);
    await expect(page(id)).rejects.toBeInstanceOf(NotFound);
  });

  test("asks a signed-out viewer to sign in", async () => {
    as("signed-out");
    expect((await page("1045")).textContent).toContain("Sign in to see this page");
  });

  test("error: says labd did not answer, and asks again by itself", async () => {
    as("maintainer", "error");
    vi.useFakeTimers();
    try {
      expect(byText(await page("1045"), "[role=alert] p", "The lab could not answer")).toBeDefined();
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(router.refresh).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test("links its files under the build's base path", async () => {
    as("maintainer");
    const root = await page("1045");
    const file = root.querySelector<HTMLAnchorElement>('a[href$="/files/omt/report.json"]')!;
    expect(file.getAttribute("href")).toBe(`${process.env.LAB_WEB_BASE_PATH ?? ""}/relay/api/jobs/1045/files/omt/report.json`);
  });
});

describe("without fixtures", () => {
  // Without sign-in the web plays nobody. The signed-in cases use labd
  // in fleet-labd.test.tsx.
  test.each(["", "0", "true"])("LAB_WEB_FIXTURES=%j: the Jobs list and a job's page are not found, whoever is named", async (on) => {
    vi.stubEnv("LAB_WEB_SIGN_IN", "off");
    vi.stubEnv("LAB_WEB_FIXTURES", on);
    vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", "admin");
    await expect(list()).rejects.toBeInstanceOf(NotFound);
    await expect(page("1047")).rejects.toBeInstanceOf(NotFound);
    expect(await cancelJob("1047")).toMatchObject({ done: false });
    expect(await retryJob("1045")).toMatchObject({ done: false });
  });
});

describe("a running job, live", () => {
  const full = structuredClone((jobs as Job[]).find((j) => j.id === "1047")!);
  const at = (n: number): Job => ({ ...full, events: full.events!.slice(0, n), updated: full.events![n - 1].time });
  const acts = { cancel: false, retry: false };
  const lines = (root: HTMLElement) => [...root.querySelectorAll("ol[aria-label='Log lines'] li span")].map((s) => s.textContent);

  test("grows its log with each answer, and keeps it through a stale one", async () => {
    let show!: (job: Job) => void;
    function Harness() {
      const [job, setJob] = useState(at(4));
      show = setJob;
      return <JobView job={job} acts={acts} />;
    }
    const root = await render(<Harness />);
    expect(lines(root)).toEqual(full.events!.slice(0, 4).map((e) => e.msg));
    await act(async () => show(at(7)));
    expect(lines(root)).toEqual(full.events!.slice(0, 7).map((e) => e.msg));
    // An answer from before the reconnect arrives late.
    await act(async () => show(at(5)));
    expect(lines(root)).toEqual(full.events!.slice(0, 7).map((e) => e.msg));
    await act(async () => show(at(9)));
    expect(lines(root)).toEqual(full.events!.map((e) => e.msg));
  });

  test("Pause holds the log; Resume shows what came meanwhile", async () => {
    let show!: (job: Job) => void;
    function Harness() {
      const [job, setJob] = useState(at(4));
      show = setJob;
      return <JobView job={job} acts={acts} />;
    }
    const root = await render(<Harness />);
    await click(byText(root, "button", "Pause"));
    await act(async () => show(at(6)));
    expect(lines(root)).toHaveLength(4);
    expect(root.textContent).toContain("Paused, 2 new lines");
    await click(byText(root, "button", "Resume"));
    expect(lines(root)).toHaveLength(6);
  });

  test("a log paused when its job ends can still be resumed", async () => {
    let show!: (job: Job) => void;
    function Harness() {
      const [job, setJob] = useState(at(4));
      show = setJob;
      return <JobView job={job} acts={acts} />;
    }
    const root = await render(<Harness />);
    await click(byText(root, "button", "Pause"));
    const ended: Job = { ...full, state: "done", outcome: "pass", updated: new Date(Date.parse(full.updated) + 1000).toISOString() };
    await act(async () => show(ended));
    expect(lines(root)).toHaveLength(4);
    await click(byText(root, "button", "Resume"));
    expect(lines(root)).toEqual(full.events!.map((e) => e.msg));
    expect(byText(root, "button", "Pause")).toBeUndefined();
  });

  test("asks labd again every minute while visible, on the stream's job events and on reconnect", async () => {
    vi.useFakeTimers();
    try {
      let on!: { event(kind: string, data: string): void; reconnected(): void };
      const source = { subscribe: (h: typeof on) => ((on = h), () => {}) };
      await render(<JobView job={at(4)} acts={acts} source={source} />);
      expect(router.refresh).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(router.refresh).toHaveBeenCalledTimes(1);
      await act(async () => on.event("job", "{}"));
      await act(async () => vi.advanceTimersByTime(1000));
      expect(router.refresh).toHaveBeenCalledTimes(2);
      await act(async () => on.event("serial", "{}"));
      await act(async () => vi.advanceTimersByTime(1000));
      expect(router.refresh).toHaveBeenCalledTimes(2);
      await act(async () => on.reconnected());
      await act(async () => vi.advanceTimersByTime(1000));
      expect(router.refresh).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a finished job is not followed", async () => {
    vi.useFakeTimers();
    try {
      await render(<JobView job={structuredClone((jobs as Job[]).find((j) => j.id === "1045")!)} acts={acts} />);
      await act(async () => vi.advanceTimersByTime(180_000));
      expect(router.refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
