// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cancel, cancelWrite, load as loadBuild, moreLog, tail } from "@/app/(lab)/builds/[id]/data";
import { load as loadBuilds } from "@/app/(lab)/builds/data";
import { load as loadSet } from "@/app/(lab)/builds/sets/[name]/data";
import { load as loadSets } from "@/app/(lab)/builds/sets/data";
import type { LogReply } from "@/app/(lab)/builds/[id]/actions";
import { BuildLog } from "@/components/builds/build-log";
import { BuildView } from "@/components/builds/build-view";
import { BuildsView } from "@/components/builds/builds-view";
import { SetView, SetsView } from "@/components/builds/sets-view";
import { rowOf, took, whenDay } from "@/components/builds/words";
import { type Called, forPage, type ViewerKind, viewers } from "@/lib/fixture-labd";
import builds from "./fixtures/builds/builds.json";
import { byText, press, render, soon } from "./dom";

const refreshed = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshed }),
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));

vi.stubEnv("LAB_WEB_FIXTURES", "1");

afterEach(() => {
  document.body.innerHTML = "";
  refreshed.mockReset();
});

const contract = readFileSync(join(import.meta.dirname, "..", "..", "api", "openapi.yaml"), "utf8");
const quiet = async (): Promise<LogReply> => ({ ok: true, text: "", offset: 0, state: "done" });
const running = "b1220-084112-7c3e";
const done = "b1219-221030-9d8e";

async function data<T>(called: Promise<{ ok: true; data: T } | { ok: false; sentence: string }>) {
  const c = await called;
  if (!c.ok) throw new Error(c.sentence);
  return c.data;
}

describe("who labd shows Builds and package sets", () => {
  test.each<[string, (viewer: ViewerKind) => Promise<Called<unknown>>]>([
    ["/builds", (viewer) => loadBuilds({ viewer, state: "" })],
    ["/builds/b1", (viewer) => loadBuild({ viewer, id: done, state: "" })],
    ["/builds/sets", (viewer) => loadSets({ viewer, state: "" })],
    ["/builds/sets/s", (viewer) => loadSet({ viewer, name: "aurora-7.2-rc3", state: "" })],
  ])("%s: Maintainers and Admins only; the rest not found, signed out to sign in", async (back, load) => {
    for (const viewer of viewers) {
      const page = async () => forPage(await load(viewer), viewer, back);
      if (viewer === "maintainer" || viewer === "admin") await expect(page()).resolves.toHaveProperty("data");
      else if (viewer === "signed-out") await expect(page()).rejects.toThrow(`to /sign-in?back=${encodeURIComponent(back)}`);
      else await expect(page()).rejects.toThrow("not found");
    }
  });

  test("a build or set labd does not have is not found; labd not answering is said", async () => {
    await expect(async () => forPage(await loadBuild({ viewer: "admin", id: "b0", state: "" }), "admin", "/builds/b0")).rejects.toThrow("not found");
    await expect(async () => forPage(await loadSet({ viewer: "admin", name: "x", state: "" }), "admin", "/")).rejects.toThrow("not found");
    expect(forPage(await loadBuilds({ viewer: "admin", state: "unreachable" }), "admin", "/builds")).toEqual({
      sentence: "labd is not answering: try again in a moment.",
    });
  });
});

describe("the Builds list", () => {
  test("each build says what, from where, for whose config, who asked, its state and times, as labd's page", async () => {
    const c = (await render(<BuildsView builds={await data(loadBuilds({ viewer: "maintainer", state: "" }))} />)).container;
    expect(c.querySelectorAll("tbody tr")).toHaveLength(builds.length);
    const run = c.querySelector(`#build-${running}`)?.textContent ?? "";
    expect(run).toContain("running");
    expect(run).toContain("compiling 42%");
    expect(run).toContain("@ada");
    expect(c.querySelector("#build-b1220-081500-1a2b")?.textContent).toContain("M team");
    expect(c.querySelector(`#build-${done}`)?.textContent).toContain("the lab");
    expect(c.querySelector("#build-b1217-093000-2c3d")?.textContent).toContain("not recorded");
    expect(c.querySelector("#build-b1219-160002-4f5a")?.textContent).toContain("packages from ");
    expect(byText(c, "a", "Package sets")?.getAttribute("href")).toBe("/builds/sets");
  });

  test("with no build it says how one starts", async () => {
    const c = (await render(<BuildsView builds={await data(loadBuilds({ viewer: "admin", state: "empty" }))} />)).container;
    expect(c.textContent).toContain("Nothing has been built yet.");
  });

  test("times and lengths read as labd's pages read them", () => {
    expect(whenDay("2026-12-19T22:10:30Z")).toBe("2026-12-20 08:10 AEST");
    expect([took(42), took(754), took(7300)]).toEqual(["42 s", "12 min 34 s", "2 h 1 min"]);
    expect(rowOf({ ...builds[0], source: { input: "", repo: "https://github.com/omacom/linux-aurora", ref: "integration/aurora", sha: "0123456789abcdef" } }).source).toBe(
      "omacom/linux-aurora@integration/aurora 0123456789ab",
    );
  });
});

describe("one build", () => {
  const send = async () => ({ ok: true as const, done: true as const });

  test("a finished build shows its files, artifact, log and a way to boot it, and no Cancel", async () => {
    const page = await data(loadBuild({ viewer: "maintainer", id: done, state: "" }));
    const c = (await render(<BuildView page={page} cancel={send} more={quiet} />)).container;
    expect(c.textContent).toContain("Artifact");
    expect(byText(c, "a", "The whole log")?.getAttribute("href")).toBe(`/relay/api/builds/${done}/log`);
    expect(c.querySelector(`a[href^="/relay/api/builds/${done}/files/"]`)).not.toBeNull();
    expect(byText(c, "a", "Boot this build on a Mac")?.getAttribute("href")).toMatch(/^\/boot\?mac=m1-pro&sha=[0-9a-f]{64}$/);
    expect(byText(c, "button", "Cancel")).toBeUndefined();
    expect(c.querySelector("pre")?.textContent?.split("\n")).toEqual(page.log);
  });

  test("the page starts with the log's last 40 lines", () => {
    const log = Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n");
    expect(tail(`${log}\n`)).toHaveLength(40);
    expect(tail(log).at(0)).toBe("line 10");
  });

  test("Cancel asks twice in labd's sentence, then cancels", async () => {
    const sent: boolean[] = [];
    const page = await data(loadBuild({ viewer: "maintainer", id: running, state: "" }));
    const c = (
      await render(
        <BuildView
          page={page}
          cancel={async (confirm) => {
            sent.push(confirm);
            const r = await cancel("maintainer", running, confirm, "");
            return r.ok ? ("confirm" in r.data ? { ok: true, confirm: r.data.confirm } : { ok: true, done: true }) : r;
          }}
          more={quiet}
        />,
      )
    ).container;
    await press(byText(c, "button", "Cancel"));
    expect(sent).toEqual([false]);
    const sentence = `Cancel: build ${running} stops, and a job waiting for it fails`;
    await press(await soon(() => byText(c, "button", sentence)));
    expect(sent).toEqual([false, true]);
    await soon(() => (c.textContent?.includes("Done.") ? true : undefined));
  });

  test("labd's refusal of a cancel is shown as labd says it", async () => {
    const page = await data(loadBuild({ viewer: "maintainer", id: running, state: "" }));
    const c = (
      await render(
        <BuildView
          page={page}
          cancel={async (confirm) => {
            const r = await cancel("maintainer", running, confirm, "refusing");
            return r.ok ? { ok: true, done: true } : r;
          }}
          more={quiet}
        />,
      )
    ).container;
    await press(byText(c, "button", "Cancel"));
    expect((await soon(() => c.querySelector("[role=alert]")))?.textContent).toBe(`no build ${running}`);
  });

  test("a cancel goes to labd's cancel route with confirm", () => {
    const w = cancelWrite(running, true);
    expect(contract).toContain(`\n  /api/builds/{id}/cancel:\n    post:`);
    expect(w.target).toBe(`/api/builds/${running}/cancel`);
    expect(w.body).toEqual({ confirm: true });
  });
});

describe("a build's log and state, live", () => {
  test("lines labd writes join the log as they come, and a change of state reads the page again", async () => {
    let asked = 0;
    const more = vi.fn(async (_id: string, offset: number): Promise<LogReply> => {
      asked++;
      if (asked === 1) return { ok: true, text: "[ 99%] linking vmlinux\n", offset: offset + 24, state: "running" };
      if (asked === 2) return { ok: true, text: "done: artifact ready\n", offset: offset + 21, state: "done" };
      return { ok: true, text: "", offset, state: "done" };
    });
    const c = (await render(<BuildLog id={running} lines={["compiling"]} offset={10} state="running" more={more} quiet={1} />)).container;
    await vi.waitFor(() => expect(c.querySelector("pre")?.textContent).toBe("compiling\n[ 99%] linking vmlinux\ndone: artifact ready"));
    expect(more.mock.calls.map((call) => call[1])).toEqual([10, 34]);
    await vi.waitFor(() => expect(refreshed).toHaveBeenCalledOnce());
    expect(c.querySelector("[role=status]")?.textContent).toBe("The build is done.");
  });

  test("following completes the last line of the tail without a gap or repeat", async () => {
    const more = vi.fn(async (_id: string, offset: number): Promise<LogReply> =>
      offset === 3 ? {ok:true,text:"pi",offset:5,state:"running"} : {ok:true,text:"ling\n",offset:10,state:"done"});
    const c = (await render(<BuildLog id={running} lines={["com"]} partial offset={3} state="running" more={more} />)).container;
    await vi.waitFor(() => expect(c.querySelector("pre")?.textContent).toBe("compiling"));
    expect(more.mock.calls.map(call => call[1])).toEqual([3,5]);
  });

  test("the page read again while the build runs loses no line and does not start following again", async () => {
    let release: (r: LogReply) => void = () => {};
    const more = vi.fn(
      (_id: string, offset: number) =>
        new Promise<LogReply>((resolve) => {
          release = resolve;
          void offset;
        }),
    );
    const log = (offset: number) => <BuildLog id={running} lines={["a"]} offset={offset} state="running" more={more} quiet={1} />;
    const shown = await render(log(2));
    await vi.waitFor(() => expect(more).toHaveBeenCalledOnce());
    await shown.rerender(log(40));
    await act(async () => release({ ok: true, text: "b\n", offset: 4, state: "running" }));
    await vi.waitFor(() => expect(more).toHaveBeenCalledTimes(2));
    expect(more.mock.calls.map((call) => call[1])).toEqual([2, 4]);
    expect(shown.container.querySelector("pre")?.textContent).toBe("a\nb");
  });

  test("a new function for the same question, after lines came, goes on from where the log got to", async () => {
    const answers: LogReply[] = [{ ok: true, text: "b\n", offset: 4, state: "running" }];
    const offsets: number[] = [];
    const asker = () =>
      vi.fn(async (_id: string, offset: number): Promise<LogReply> => {
        offsets.push(offset);
        return answers.shift() ?? new Promise<LogReply>(() => {});
      });
    const log = (more: (id: string, offset: number) => Promise<LogReply>) => (
      <BuildLog id={running} lines={["a"]} offset={2} state="running" more={more} quiet={1} />
    );
    const shown = await render(log(asker()));
    await vi.waitFor(() => expect(shown.container.querySelector("pre")?.textContent).toBe("a\nb"));
    await shown.rerender(log(asker()));
    await vi.waitFor(() => expect(offsets).toEqual([2, 4]));
    expect(shown.container.querySelector("pre")?.textContent).toBe("a\nb");
  });

  test("a finished build's log is not asked again", async () => {
    const more = vi.fn();
    await render(<BuildLog id={done} lines={["x"]} offset={1} state="done" more={more} />);
    expect(more).not.toHaveBeenCalled();
  });

  test("labd hands the log on from an offset, with where it ends and the build's state", async () => {
    const all = await data(moreLog("maintainer", running, 0));
    const rest = await data(moreLog("maintainer", running, 10));
    expect(all.state).toBe("running");
    expect(rest.offset).toBe(all.offset);
    expect(all.text.slice(10)).toBe(rest.text);
    expect((await moreLog("m-team", running, 0)).ok).toBe(false);
  });
});

describe("package sets", () => {
  test("the list shows every set; one set every package with its source and sha256", async () => {
    const sets = await data(loadSets({ viewer: "maintainer", state: "" }));
    const c = (await render(<SetsView sets={sets} />)).container;
    expect(c.querySelectorAll("tbody tr")).toHaveLength(sets.length);
    expect(byText(c, "a", "aurora-7.2-rc3")?.getAttribute("href")).toBe("/builds/sets/aurora-7.2-rc3");
    document.body.innerHTML = "";
    const set = await data(loadSet({ viewer: "maintainer", name: "aurora-7.2-rc3", state: "" }));
    const s = (await render(<SetView set={set} />)).container;
    expect(s.querySelectorAll("tbody tr")).toHaveLength(set.items?.length ?? 0);
    expect(s.textContent).toContain("Frozen: it never changes.");
    expect(s.querySelector('a[href^="/builds/b"]')).not.toBeNull();
  });

  test("with no set it says so", async () => {
    const c = (await render(<SetsView sets={await data(loadSets({ viewer: "admin", state: "empty" }))} />)).container;
    expect(c.textContent).toContain("No package set yet.");
  });
});

test("the build list, details and package sets retain labd's columns and facts", async () => {
  const viewer = "maintainer";
  const list = (await render(<BuildsView builds={await data(loadBuilds({ viewer, state: "" }))} />)).container;
  const headings = (root: Element) => [...root.querySelectorAll("thead th")].map(th => th.textContent);
  expect(headings(list)).toEqual(["Build", "What", "Config of", "Asked by", "State", "When", "Took"]);
  for (const b of builds) {
    const row = list.querySelector("#build-" + b.id)!;
    const cells = row.querySelectorAll("td");
    expect(row.querySelector("a")?.getAttribute("href")).toBe("/builds/" + b.id);
    expect(cells[0].textContent).toBe(b.id);
    expect(cells[1].textContent).toContain(b.release || (b.kind === "package" ? "packages from" : "a kernel"));
    expect(cells[2].textContent).toBe(b.device || b.config_name || "–");
    expect(cells[3].textContent).toContain(b.asked_by === "labd" ? "the lab" : b.asked_by ? "@" + b.asked_by : "not recorded");
    expect(cells[4].textContent).toContain(b.state);
    expect(cells[5].textContent).toBe(whenDay(b.created));
    expect(cells[6].textContent).toBe(b.seconds ? took(b.seconds) : "–");
  }
  for (const [id, text] of [["b1219-160002-4f5a", "makepkg stopped: a source's sha256 does not match"],
    ["b1218-101500-6b7c", "reused"], [running, "compiling 42%"]]) {
    const build = await data(loadBuild({ viewer, id, state: "" }));
    const view = await render(<BuildView page={build} cancel={vi.fn()} more={quiet} />);
    expect(view.container.textContent).toContain(text);
    view.unmount();
  }
  const page = await data(loadBuild({ viewer, id: done, state: "" }));
  const root = (await render(<BuildView page={page} cancel={vi.fn()} more={quiet} />)).container;
  const facts = Object.fromEntries([...root.querySelectorAll("dt")].map(dt => [dt.textContent, dt.nextElementSibling?.textContent]));
  expect(facts).toEqual({
    Build: done, "Asked by": "the lab", Asked: "2026-12-20 08:10 AEST", Started: "2026-12-20 08:10 AEST, on lab-builder",
    Took: "20 min 26 s", Source: "omacom/linux-aurora@integration/aurora 3f2a9c1d7e4b",
    Config: "m1-pro's beef3456", Artifact: page.build.artifact + "142 MB",
  });
  expect(headings(root)).toEqual(["File", "Size", "sha256"]);
  expect(root.textContent).toContain("7.2.0-aurora1");
  const files = root.querySelectorAll("tbody tr");
  page.build.files!.forEach((f, i) => {
    expect(files[i].querySelector("a")?.getAttribute("href")).toBe(`/relay/api/builds/${done}/files/${f.name}`);
    expect([...files[i].querySelectorAll("td")].map(td => td.textContent)).toEqual([f.name, ["142 MB", "2 MB"][i], f.sha256]);
  });
  const sets = await data(loadSets({ viewer, state: "" }));
  const index = (await render(<SetsView sets={sets} />)).container;
  expect(headings(index)).toEqual(["Set", "Packages", "Captured from", "Made by", "When"]);
  for (const set of sets) {
    const line = index.querySelector(`[id="set-${set.name}"]`)!;
    expect([...line.querySelectorAll("td")].map(td => td.textContent)).toEqual([
      set.name, String(set.items?.length), set.captured_from || "–", set.created_by ? "@" + set.created_by : "–", whenDay(set.created),
    ]);
    const detail = (await render(<SetView set={set} />)).container;
    if (set.captured_from) expect(detail.textContent).toContain("captured from " + set.captured_from);
    expect(detail.textContent).toContain(`Packages (${set.items?.length})`);
    expect(headings(detail)).toEqual(["Package", "Source", "Version", "sha256"]);
    expect(detail.textContent).toContain(`Made by ${set.created_by ? "@" + set.created_by : "the lab"} on ${whenDay(set.created)}`);
    const items = detail.querySelectorAll("tbody tr");
    set.items?.forEach((item, i) => {
      expect([...items[i].querySelectorAll("td")].map(td => td.textContent)).toEqual([item.package,
        item.source + (item.source === "build" ? " " + item.ref : "") + (item.file || ""),
        item.version || "–", item.sha256 || "from the repositories"]);
    });
  }
});
