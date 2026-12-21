import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ResultsError from "@/app/(lab)/results/error";
import AuroraPage from "@/app/(lab)/results/aurora/page";
import ComparePage from "@/app/(lab)/results/compares/[id]/page";
import ComparesPage from "@/app/(lab)/results/compares/page";
import DataPage from "@/app/(lab)/results/data/page";
import FeaturePage from "@/app/(lab)/results/features/[id]/page";
import FeaturesPage from "@/app/(lab)/results/features/page";
import GapsPage from "@/app/(lab)/results/gaps/page";
import ModelPage from "@/app/(lab)/results/models/[board]/page";
import ModelsPage from "@/app/(lab)/results/models/page";
import MatrixPage from "@/app/(lab)/results/page";
import ReportPage from "@/app/(lab)/results/reports/[id]/page";
import ReportsPage from "@/app/(lab)/results/reports/page";
import OldReportLink from "@/app/(lab)/reports/[id]/page";
import { playedActs } from "@/lib/results/played";
import { type Ask, notFound, render, shown, violations } from "./render";

beforeEach(() => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  playedActs.hidden.clear();
  playedActs.deleted.clear();
  playedActs.published.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type Page = Parameters<typeof render>[0];
const pages: [string, Page, Ask][] = [
  ["the matrix", MatrixPage, {}],
  ["the matrix as a table", MatrixPage, { search: { view: "table" } }],
  ["the models", ModelsPage, {}],
  ["a model", ModelPage, { params: { board: "j314s" } }],
  ["the features", FeaturesPage, {}],
  ["a feature", FeaturePage, { params: { id: "gpu" } }],
  ["the kernel gaps", GapsPage, {}],
  ["the kernel gaps to a Maintainer", GapsPage, { search: { as: "maintainer" } }],
  ["Aurora", AuroraPage, {}],
  ["the data", DataPage, {}],
  ["the reports", ReportsPage, {}],
  ["the reports to a Maintainer", ReportsPage, { search: { as: "maintainer" } }],
  ["a report", ReportPage, { params: { id: "q4Xh2LmA9pRt" } }],
  ["an unattended Hidden report to a Maintainer", ReportPage, { params: { id: "Hd5sP8gQ2uJx" }, search: { as: "maintainer" } }],
  ["the Compares to a Maintainer", ComparesPage, { search: { as: "maintainer" } }],
  ["a published Compare", ComparePage, { params: { id: "j-1050" } }],
  ["a private Compare to a Maintainer", ComparePage, { params: { id: "j-1057" }, search: { as: "maintainer" } }],
];
const empties: [string, Page, Ask, string][] = [
  ["the matrix", MatrixPage, {}, "No reports yet."],
  ["the models", ModelsPage, {}, "No reports yet."],
  ["the features", FeaturesPage, {}, "No reports match these filters yet."],
  ["the kernel gaps", GapsPage, {}, "None open."],
  ["Aurora", AuroraPage, {}, "No Verified run on the Aurora kernel has been uploaded yet"],
  ["the reports", ReportsPage, {}, "No reports yet"],
  ["the Compares", ComparesPage, { search: { as: "maintainer" } }, "No Compare has run yet"],
];

describe("each page", () => {
  test.each(pages)("%s passes axe", async (_, page, ask) => {
    const { dom } = await render(page, ask);
    expect(await violations(dom)).toEqual([]);
  });

  test.each(empties)("%s says when there is nothing yet, and passes axe", async (_, page, ask, words) => {
    const { dom, text } = await render(page, { ...ask, search: { ...ask.search, fixture: "empty" } });
    expect(text).toContain(words);
    expect(await violations(dom)).toEqual([]);
  });

  test.each(pages)("%s fails as labd does when labd does not answer", async (_, page, ask) => {
    await expect(render(page, { ...ask, search: { ...ask.search, fixture: "error" } })).rejects.toThrow("labd did not answer.");
  });

  test("a failed page says so, offers to try again, and passes axe", async () => {
    const { dom, document } = shown(<ResultsError error={new Error("labd did not answer.")} reset={() => {}} />);
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/couldn.t|could not|did not/i);
    expect([...document.querySelectorAll("button")].map((b) => b.textContent)).toContain("Try again");
    expect(await violations(dom)).toEqual([]);
  });

  test.each(pages)("%s is not found while the web reads no fixtures, so nothing shows before labd is reached", async (_, page, ask) => {
    vi.stubEnv("LAB_WEB_FIXTURES", "");
    await notFound(page, ask);
  });
});

describe("the matrix", () => {
  test("says each cell's result in words and a glyph, not by colour alone", async () => {
    for (const view of ["", "table"]) {
      const { document } = await render(MatrixPage, { search: view ? { view } : {} });
      const cells = [...document.querySelectorAll("[data-cell]")];
      expect(cells.length).toBeGreaterThan(10);
      for (const cell of cells) {
        const words = cell.textContent ?? "";
        expect(words, cell.outerHTML).toMatch(/works|partial|regression|doesn.t work|expected missing|unknown hardware|not on this Mac|not tested/);
        // Its details, which a pointer or the keyboard shows, are its description.
        const tip = document.getElementById(cell.getAttribute("aria-describedby") ?? "");
        expect(tip?.textContent, cell.outerHTML).toMatch(/\w/);
      }
      // The legend gives every glyph its words.
      const legend = document.querySelector('[aria-label="Colour code"]')?.textContent ?? "";
      for (const words of ["works", "partial", "regression", "doesn't work", "unconfirmed"]) expect(legend).toContain(words);
    }
  });

  test("lets the keyboard into the grid at one cell only", async () => {
    const { document } = await render(MatrixPage);
    expect(document.querySelectorAll('[data-cell][tabindex="0"]')).toHaveLength(1);
    expect(document.querySelector('[data-cell][tabindex="0"]')?.getAttribute("data-cell")).toBe("0:0");
  });

  test("sends its exports to labd's own address", async () => {
    const { document } = await render(MatrixPage, { search: { model: "j314s" } });
    const hrefs = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "").filter((h) => h.includes("/api/"));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href).toMatch(/^\/api\/v1\/[a-z.]+(\?|$)/);
  });
});

describe("what the pages show", () => {
  test("the table look survives grouping and filtering, which labd's links know nothing of", async () => {
    const { document } = await render(MatrixPage, { search: { view: "table" } });
    for (const link of document.querySelectorAll('nav[aria-label="Group by"] a')) expect(link.getAttribute("href")).toMatch(/[?&]view=table\b/);
    expect(document.querySelector<HTMLInputElement>('form[role="search"] input[type="hidden"][name="view"]')?.value).toBe("table");
    // A filter chip and clear, labd's links too, keep it.
    const { FilterBar } = await import("@/components/results/filter-bar");
    const bar = { ...(await import("@/test/fixtures/matrix/default.json")).Bar, Chips: [{ Key: "stack", Words: "stack converged", Href: "/matrix?model=j314s" }], Clear: "/matrix" };
    const filtered = shown(<FilterBar bar={bar as never} keep={{ view: "table" }} />).document;
    expect(filtered.querySelector('a[aria-label="Remove the filter stack converged"]')?.getAttribute("href")).toBe("/results?model=j314s&view=table");
    expect([...filtered.querySelectorAll("a")].find((a) => a.textContent === "clear")?.getAttribute("href")).toBe("/results?view=table");
    const heat = await render(MatrixPage);
    expect(heat.document.querySelector('form[role="search"] input[name="view"]')).toBeNull();
  });

  test("a result with no run to open still takes the keyboard and has its details", async () => {
    const { Result } = await import("@/components/results/square");
    const page = await render(ModelPage, { params: { board: "j314s" } });
    const cell = { ...(await import("@/test/fixtures/matrix/default.json")).Matrix.Groups[0].Row.Cells[0], Link: "" };
    for (const { document } of [page, shown(<Result cell={cell} id="r" />)]) {
      const squares = [...document.querySelectorAll("[aria-describedby]")];
      expect(squares.length).toBeGreaterThan(0);
      for (const el of squares) {
        if (el.tagName === "SPAN") expect(el.getAttribute("tabindex")).toBe("0");
        expect(document.getElementById(el.getAttribute("aria-describedby") ?? "")?.getAttribute("role")).toBe("tooltip");
      }
    }
    expect(shown(<Result cell={cell} id="r" />).document.querySelector('span[tabindex="0"][aria-describedby="r-tip"]')).not.toBeNull();
    expect(shown(<Result cell={cell} id="r" />).text).toContain(cell.Title);
  });

  test("a Compare's packages show their name, version and digest", async () => {
    const { text } = await render(ComparePage, { params: { id: "j-1050" } });
    expect(text).toContain("linux-aurora 7.1.11.aurora1-3 0f3a");
  });

  test("Aurora says how many Verified machines found each result", async () => {
    const { document } = await render(AuroraPage);
    expect(document.querySelector('tr[data-feature="gpu"]')?.textContent).toMatch(/\d+ works/);
  });

  test("a report's build links to the reports of that very build", async () => {
    const { document } = await render(ReportPage, { params: { id: "q4Xh2LmA9pRt" } });
    expect(document.querySelector('a[href^="/results/reports?build="]')?.getAttribute("href")).toBe(
      `/results/reports?build=${encodeURIComponent("converged 4.0.2 build b2c4e0")}`,
    );
  });

  test("a retired handle is greyed", async () => {
    const { MacHandleView } = await import("@/components/results/bits");
    const { document } = shown(<MacHandleView mac={{ handle: "ada", state: "retired", words: "retired" }} />);
    expect(document.querySelector('[data-handle-state="retired"] span')?.className).toContain("text-muted-foreground");
  });
});

describe("who sees what", () => {
  test("a Hidden report is not found but to a Maintainer, who is told it is hidden", async () => {
    for (const as of ["", "signed-out", "m-team"]) await notFound(ReportPage, { params: { id: "Hd5sP8gQ2uJx" }, search: as ? { as } : {} });
    const { text } = await render(ReportPage, { params: { id: "Hd5sP8gQ2uJx" }, search: { as: "maintainer" } });
    expect(text).toContain("hidden by a Maintainer");
  });

  test("an old report link opens the report at its new address, where labd decides who sees it", async () => {
    await expect(OldReportLink({ params: Promise.resolve({ id: "Hd5sP8gQ2uJx" }) } as never)).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;replace;\/results\/reports\/Hd5sP8gQ2uJx;308;/),
    });
  });

  test("a report nobody has is not found", async () => {
    await notFound(ReportPage, { params: { id: "nothing-here" }, search: { as: "maintainer" } });
    await notFound(ReportPage, { params: { id: "../../package" } });
  });

  test("the public reports list shows published reports only, and no Maintainer's tools or how a report arrived", async () => {
    for (const as of ["", "m-team"]) {
      const { document, text } = await render(ReportsPage, { search: as ? { as } : {} });
      expect(text).not.toContain("Hd5sP8gQ");
      expect(document.querySelector("#all-reports")).toBeNull();
      expect(document.querySelectorAll("button")).toHaveLength(0);
      expect(text).not.toMatch(/arrived|asked by|queued by/i);
      expect(document.querySelector('a[href^="/jobs/"]')).toBeNull();
    }
  });

  test("a Maintainer sees every report, Hidden ones too, with Hide, Show and Delete", async () => {
    const { document } = await render(ReportsPage, { search: { as: "maintainer" } });
    const every = document.querySelector("#all-reports");
    expect(every?.querySelector("#admin-report-Hd5sP8gQ2uJx")?.getAttribute("data-state")).toBe("hidden");
    const labels = [...(every?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"));
    expect(labels).toContain("Show report Hd5sP8gQ2uJx");
    expect(labels).toContain("Hide report q4Xh2LmA9pRt");
    expect(labels).toContain("Delete report q4Xh2LmA9pRt");
  });

  test("a report page shows no account its Mac was signed in as", async () => {
    for (const id of ["q4Xh2LmA9pRt", "Zb7nK3vY1cWe", "Lm2tR6wE4yNa", "Wc9jF1kT7oBs"]) {
      const { text } = await render(ReportPage, { params: { id } });
      expect(text, id).not.toMatch(/signed in as|account|uploaded by/i);
    }
  });

  test("the issue column of the kernel gaps is a Maintainer's", async () => {
    const anyone = await render(GapsPage);
    expect(anyone.document.querySelector('a[href*="/issues/new"]')).toBeNull();
    expect(anyone.html).not.toContain(">Issue<");
    const maintainer = await render(GapsPage, { search: { as: "maintainer" } });
    expect(maintainer.document.querySelector('a[href*="/issues/new"]')).not.toBeNull();
  });

  test("the Compares list is a Maintainer's alone", async () => {
    for (const as of ["", "signed-out", "m-team"]) await notFound(ComparesPage, { search: as ? { as } : {} });
  });

  test("a Compare not yet published is a Maintainer's, who may publish it", async () => {
    for (const as of ["", "m-team"]) await notFound(ComparePage, { params: { id: "j-1057" }, search: as ? { as } : {} });
    const { document } = await render(ComparePage, { params: { id: "j-1057" }, search: { as: "maintainer" } });
    expect([...document.querySelectorAll("button")].map((b) => b.textContent)).toContain("Publish");
  });

  test("a published Compare is anyone's, with nothing to publish", async () => {
    for (const as of ["", "m-team", "maintainer"]) {
      const { document, text } = await render(ComparePage, { params: { id: "j-1050" }, search: as ? { as } : {} });
      expect(text).toContain("Published");
      expect(document.querySelectorAll("button")).toHaveLength(0);
    }
  });

  test("a report a Maintainer hid leaves the public pages, and one deleted leaves every page", async () => {
    playedActs.hidden.set("q4Xh2LmA9pRt", true);
    expect((await render(ReportsPage)).document.querySelector("#report-q4Xh2LmA9pRt")).toBeNull();
    await notFound(ReportPage, { params: { id: "q4Xh2LmA9pRt" } });
    expect((await render(ReportPage, { params: { id: "q4Xh2LmA9pRt" }, search: { as: "maintainer" } })).text).toContain("hidden by a Maintainer");
    playedActs.deleted.add("q4Xh2LmA9pRt");
    await notFound(ReportPage, { params: { id: "q4Xh2LmA9pRt" }, search: { as: "maintainer" } });
  });
});

test("confirmed only keeps labd's glyph on hidden matrix cells and feature chips", async () => {
  const matrix = await import("@/app/(lab)/results/data");
  const features = await import("@/app/(lab)/results/features/data");
  const search = { confirmed: "1" };
  const m = (await matrix.load(search))!;
  const f = (await features.load(search))!;
  const cell = m.Matrix.Groups![0].Row.Cells![0];
  const chip = f.Layers!.flatMap(l => l.Features ?? []).flatMap(row => row.Results ?? [])[0];
  Object.assign(cell, { State: "hidden", Glyph: "~" });
  Object.assign(chip, { Class: "cell cell-not-tested cell-hidden", Glyph: "!" });
  vi.spyOn(matrix, "load").mockResolvedValue(m);
  vi.spyOn(features, "load").mockResolvedValue(f);
  for (const view of ["heatmap", "table"]) {
    const { document } = await render(MatrixPage, { search: { ...search, view } });
    expect.soft(document.querySelector('[data-state="hidden"] > [aria-hidden]')?.textContent).toBe("~");
  }
  const { document } = await render(FeaturesPage, { search });
  expect(document.querySelector("[data-board] a > [aria-hidden]")?.textContent).toBe("!");
});

test("Aurora names its kernel source and explains each row's links", async () => {
  const { document } = await render(AuroraPage);
  expect.soft(document.querySelector('h1 + p a[href="https://github.com/omacom/linux"]')?.textContent).toBe("omacom/linux");
  expect(document.querySelector("#sources")?.textContent).toContain("Each row links the runs behind it and the Aurora versions they ran");
});

test("links in Results text have a visible underline", async () => {
  for (const [name, page, ask] of pages) {
    const { document } = await render(page, ask);
    for (const a of document.querySelectorAll("a.text-link")) {
      expect(a.matches(".underline.underline-offset-2"), name + " " + a.textContent).toBe(true);
    }
  }
});

test("the report id can be copied and every check's evidence takes keyboard focus by name", async () => {
  const id = "q4Xh2LmA9pRt";
  const { document } = await render(ReportPage, { params: { id } });
  expect.soft(document.querySelector('button[aria-label="Copy report id"]')?.parentElement?.textContent).toBe(id);
  const evidence = document.querySelectorAll("#checks pre");
  expect(evidence.length).toBeGreaterThan(0);
  for (const pre of evidence) {
    expect(pre.getAttribute("tabindex")).toBe("0");
    expect(pre.getAttribute("role")).toBe("region");
    expect(pre.getAttribute("aria-label")).toContain(pre.closest("li")!.id.slice("check-".length));
  }
});
