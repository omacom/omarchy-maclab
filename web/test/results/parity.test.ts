// @vitest-environment jsdom
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Schemas } from "@/lib/labd/contract";
import Candidates from "@/app/(lab)/candidates/page";
import Candidate from "@/app/(lab)/candidates/[set]/page";
import { byChip, chipIn } from "@/lib/chips";
import Matrix from "@/app/(lab)/results/page";
import Models from "@/app/(lab)/models/page";
import Model from "@/app/(lab)/models/[board]/page";
import Features from "@/app/(lab)/results/features/page";
import Feature from "@/app/(lab)/results/features/[id]/page";
import Gaps from "@/app/(lab)/results/gaps/page";
import Data from "@/app/(lab)/results/data/page";
import Aurora from "@/app/(lab)/results/aurora/page";
import { ask, startLabd, type Labd } from "../labd";
import { click, render } from "../pages/render";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Reports from "@/app/(lab)/results/reports/page";
import Report from "@/app/(lab)/results/reports/[id]/page";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const set = "apple-test-1937418f520b-20260926";
const report = "run000000000000000000001";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", async () => (await import("../pages/mocks")).navigation);
vi.mock("next/link", async () => ({ default: (await import("../pages/mocks")).Link }));

let labd: Labd;
beforeAll(async () => {
  labd = await startLabd();
  const db = new DatabaseSync(join(labd.socket, "../../data/reports.db"));
  try {
    const body = readFileSync(join(import.meta.dirname, "../../../schema/golden/m2-max-converged.json"), "utf8");
    const run = JSON.parse(body);
    run.inventory.unclaimed = [{ compatible: "apple,isp-t6000", outcome: "unknown-hardware" }];
    // Disagreement within a feature, and a separate outright failure.
    for (const check of run.checks) {
      if (["setup.first-boot-hardware", "display.backlight"].includes(check.id)) {
        check.status = "fail";
        check.classification.outcome = "fails";
      }
    }
    run.system.candidate_set = set;
    const now = Date.now() * 1000;
    db.prepare(`INSERT INTO reports (public_id,deletion_token_digest,schema_version,body,created_at,updated_at,
      verified,machine_id) VALUES (?, '', 1, ?, ?, ?, 1, 'sample')`).run(report, JSON.stringify(run), now, now);
    const matched = JSON.parse(body);
    delete matched.system.candidate_set;
    db.prepare(`INSERT INTO reports(public_id,deletion_token_digest,schema_version,body,created_at,updated_at,verified,machine_id)
      VALUES('run000000000000000000002','',1,?,?,?,0,'other')`).run(JSON.stringify(matched), now - 1, now - 1);
    db.prepare("ATTACH DATABASE ? AS lab").run(join(labd.socket, "../../data/labd.db"));
    db.prepare(`INSERT INTO lab.releases(name,frozen_at,manifest_sha256,kernel,packages,macs)
      VALUES('9.9',1,?,'stable',?,'[]')`).run("1".repeat(64), JSON.stringify(run.system.packages));
    db.prepare(`INSERT INTO lab.release_verdicts(release,at,state,note,handle)
      VALUES('9.9',2,'not_qualified','check again','ada')`).run();
    db.prepare("INSERT INTO mac_handle_keys(machine_id,device_key,created_at,used_at) VALUES ('sample',?,?,?)")
      .run("d".padEnd(25, "0"), now, now);
  } finally {
    db.close();
  }
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
}, 120_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await labd?.stop();
});

function resultTarget(href: string) {
  return href.replace(/^\/matrix/, "/results").replace(/^\/(features|reports|gaps|aurora|data)\b/, "/results/$1");
}

// Compare the web with the JSON for the same signed-out record.
async function compare<K extends keyof Schemas>(path: string, page: (props: never) => Promise<React.ReactNode>,
  params = {}, searchParams = {}) {
  const api = await ask(labd.socket, "/api/" + path);
  expect(api.status).toBe(200);
  const root = await render(await page({ params: Promise.resolve(params), searchParams: Promise.resolve(searchParams) } as never));
  for (const button of root.querySelectorAll("button[aria-expanded=false]"))
    if (button.textContent?.includes("Show builds")) await click(button);
  const data: Schemas[K] = JSON.parse(api.body);
  return { root, data };
}

test("the matrix and its table keep every summary and build cell", async () => {
  for (const view of ["heatmap", "table"]) {
    const { root, data } = await compare<"MatrixPage">("matrix", Matrix, {}, { view });
    expect(root.querySelector("strong")?.textContent).toBe(data.Bar.CountWords);
    const rows = [...root.querySelectorAll("tr[data-board]")];
    const expected = byChip(data.Matrix.Groups ?? [], g => chipIn(g.Row.Name)).flatMap(([, groups]) => groups).flatMap(g => [g.Row, ...g.Builds ?? []]);
    expect(rows).toHaveLength(expected.length);
    expected.forEach((row, i) => {
      expect(rows[i].querySelector("th")?.textContent).toContain(row.Meta);
      if (row.ToggleID) expect(rows[i].querySelector("button")?.textContent).toContain(`(${row.Builds})`);
      const cells = [...rows[i].querySelectorAll("[data-cell]")];
      expect(cells.map(c => [c.parentElement?.dataset.feature, c.getAttribute("data-state")]))
        .toEqual(row.Cells?.map(c => [c.Feature, c.State]));
      row.Cells?.forEach((c, j) => {
        expect(cells[j].textContent).toContain(c.Glyph);
        expect(cells[j].getAttribute("href")).toBe(c.Link ? resultTarget(c.Link) : null);
        expect(cells[j].parentElement?.textContent).toContain(c.Title);
      });
    });
  }
});

test("Models lists the whole inventory, including gaps and per-board support", async () => {
  const { root, data } = await compare<"ModelsPage">("models", Models, {}, { view: "testing" });
  expect(root.textContent).toContain(`${data.Agreement} machines`);
  const books = data.Support!.filter(m => m.Name.includes("MacBook"));
  expect(books.length).toBeGreaterThanOrEqual(42);
  expect(root.querySelectorAll("[data-board]")).toHaveLength(books.length);
  await click(root.querySelector("#desktops-heading button"));
  expect(root.querySelectorAll("[data-board]")).toHaveLength(data.Support!.length);
  for (const model of data.Support!) {
    const tr = root.querySelector(`#model-${model.Board}`)!;
    const point = model.History?.at(-1);
    expect(tr.querySelector("button")?.title).toBe(model.Name);
    expect(tr.querySelector("button")?.textContent).toContain(model.Board.toUpperCase());
    if (!point) {
      expect(tr.textContent).toContain(model.ReferenceSince ? "Reference only" : "No Omarchy report");
      continue;
    }
    expect(tr.querySelector('[aria-label^="Graphics ·"]')?.getAttribute("data-state"))
      .toBe(point.Evidence?.find(e => e.Feature === "gpu")?.State ?? "not-tested");
    await click(tr.querySelector("button"));
    expect(root.querySelector(`a[href="/models/${model.Board}"]`)).toBeTruthy();
    expect(root.textContent).toContain(model.Runs!.at(-1)!.Kernel);
  }
});

function squares(row: Element, cells: { Tip: Schemas["TipView"]; Glyph: string; Link: string }[]) {
  const tips = row.querySelectorAll('[role="tooltip"]');
  expect(tips).toHaveLength(cells.length);
  cells.forEach(({ Tip, Glyph, Link }, i) => {
    const mark = tips[i].previousElementSibling!;
    expect(mark.querySelector("[aria-hidden]")?.textContent).toBe(Glyph);
    expect(mark.getAttribute("href")).toBe(Link ? resultTarget(Link) : null);
    expect(tips[i].textContent).toContain(Tip.Meaning);
    expect(tips[i].textContent).toContain(Tip.Confidence);
    if (Tip.Heading) expect(tips[i].textContent).toContain(Tip.Heading);
    for (const line of Tip.Lines ?? []) expect(tips[i].textContent).toContain(line);
  });
}

function checkRuns(root: Element, runs: Schemas["RunView"][]) {
  expect([...root.querySelectorAll("tr[id^=report-]")].map(row => row.id)).toEqual(runs.map(r => "report-" + r.PublicID));
  for (const run of runs) {
    const selector = "#report-" + run.PublicID;
    const row = root.querySelector(selector)!;
    const { Build: b, Counts: c, Mac: mac } = run;
    const build = b ? [b.Release && "image " + b.Release, b.Label, b.SetPage && "set page",
      b.Runtime && "runtime " + b.Runtime, b.MatchedSet && "set " + b.MatchedSet, ...b.Extras ?? []]
      .filter(Boolean).join(" · ") : "–";
    expect([...row.querySelectorAll("td")].map(td => td.textContent)).toEqual([
      run.Uploaded, run.Model, run.Label, build, run.Kernel,
      `${c.Pass} pass ${c.Fail} fail ` + (c.Gap ? c.Gap + " gap " : "") + c.Skip + " skip",
      run.Verified ? "verified" : "community", mac ? (mac.handle ? "@" + mac.handle : "") + mac.words : "",
    ]);
    expect([...row.querySelectorAll("a")].map(a => a.getAttribute("href"))).toEqual(
      [run.Href, b?.Href, b?.SetPage, b?.SetHref].filter(Boolean).map(href => resultTarget(href!)));
    if (b) expect(row.querySelector("td:nth-child(4) a")?.getAttribute("title")).toBe(b.Words);
    if (run.Mac) expect(root.querySelector(selector + ` [data-handle-state="${run.Mac.state}"] svg`)).toBeTruthy();
  }
}

test("Reports keeps every published run and distinguishes an empty filter", async () => {
  const { root, data } = await compare<"ReportsPage">("results/reports", Reports);
  expect(data.Reports).toHaveLength(2);
  checkRuns(root, data.Reports!);
  const empty = await compare<"ReportsPage">("results/reports?model=j999", Reports, {}, { model: "j999" });
  expect(empty.root.querySelector("#published")?.textContent).toContain("No reports match these filters yet.");
});

test("a model keeps every expectation, result and run count", async () => {
  const { root, data } = await compare<"ModelPage">("models/j416c", Model, { board: "j416c" });
  for (const f of data.Features ?? []) {
    const row = root.querySelector(`#feature-${f.ID}`)!;
    squares(row, (f.Cells ?? []).map(c => ({ ...c, Glyph: c.Glyph === data.Legend.Works ? "Pass" : c.Glyph })));
    expect(row.textContent).not.toContain("✓");
    for (const e of f.Expected ?? []) expect(row.textContent).toContain(e.Words);
  }
  checkRuns(root, data.Reports!);
  for (const r of data.Reports ?? [])
    for (const [key, n] of Object.entries(r.Counts))
      if (key !== "Gap" || n) expect(root.querySelector(`#report-${r.PublicID}`)?.textContent).toContain(n + " " + key.toLowerCase());
});

test("Features keeps the check counts and each result, including a feature's build history", async () => {
  const { root, data } = await compare<"FeaturesPage">("features", Features);
  expect(root.textContent).toContain(data.Bar.CountWords);
  expect(root.textContent).toContain("Feature catalogue v" + data.Version);
  for (const layer of data.Layers ?? []) for (const f of layer.Features ?? []) {
    const row = root.querySelector(`#feature-${f.ID}`)!;
    expect(row.querySelector("a")?.getAttribute("href")).toBe(resultTarget(f.Href));
    expect(row.querySelector("td:nth-child(2)")?.textContent).toBe(f.Checks);
    squares(row, (f.Results ?? []).map(r => ({ ...r, Link: r.Href })));
  }
  const detail = await compare<"FeaturePage">("features/gpu", Feature, { id: "gpu" });
  expect(detail.root.textContent).toContain(detail.data.Bar.CountWords);
  for (const chip of detail.data.Chips ?? []) {
    const cells = detail.root.querySelectorAll(`#chip-${chip.Key} td`);
    expect([...cells].map(c => c.textContent)).toEqual([chip.Name, ...chip.Expected!.map(e => e.Words)]);
  }
  for (const check of detail.data.Checks ?? []) expect(detail.root.textContent).toContain(check);
  const toggles = detail.root.querySelectorAll("#results button[aria-expanded]");
  detail.data.Results?.forEach((r, i) => expect(toggles[i].textContent).toContain(`(${r.Builds!.length})`));
  const results = detail.data.Results!.flatMap(r => [r, ...r.Builds ?? []]);
  squares(detail.root, results.map(r => r.Cell));
  const rows = detail.root.querySelectorAll("tr td:nth-child(3)");
  results.forEach((r, i) => expect(rows[i].textContent).toBe(r.Words));
});

function checkRunLinks(row: Element, runs: Schemas["RunLinksView"]) {
  const links = [...row.querySelectorAll("a[href^='/results/reports/']")];
  expect(links.map(a => [a.getAttribute("href"), a.textContent, a.getAttribute("title")]))
    .toEqual((runs.Links ?? []).map(l => [resultTarget(l.Href), l.Name, l.Title || null]));
}

test("Gaps keeps every listed feature and its chips", async () => {
  const { root, data } = await compare<"GapsPage">("gaps", Gaps);
  const hardware = root.querySelectorAll("#unclaimed-hardware tbody tr");
  expect(data.Unclaimed).toHaveLength(1);
  data.Unclaimed?.forEach((u, i) => {
    expect(hardware[i].querySelector("td:nth-child(5)")?.textContent).toBe(String(u.Machines));
    checkRunLinks(hardware[i], u.Runs);
  });
  const rows = [...root.querySelectorAll("#missing-in-aurora tbody tr, #unverified-in-aurora tbody tr")];
  const gaps = [...data.Missing.Gaps ?? [], ...data.Unverified.Gaps ?? []];
  expect(rows).toHaveLength(gaps.length);
  gaps.forEach((g, i) => {
    expect(rows[i].querySelector("a")?.getAttribute("href")).toBe(resultTarget(g.Href));
    expect(rows[i].textContent).toContain(g.Chips);
  });
});

test("Aurora keeps each chip's totals, feature states and machine counts", async () => {
  const { root, data } = await compare<"AuroraPage">("aurora", Aurora);
  expect(root.textContent).toContain("feature catalogue v" + data.Version);
  for (const chip of data.Chips ?? []) {
    const section = root.querySelector(`#chip-${chip.Key}`)!;
    expect(section.textContent).toContain(chip.Line);
    for (const c of chip.Rows ?? []) {
      const row = section.querySelector(`[data-feature="${c.Feature}"]`)!;
      expect(row.getAttribute("data-state")).toBe(c.State);
      const cells = row.querySelectorAll("td");
      expect(cells[1].textContent).toContain(c.Badge.Label);
      if (c.Tested) expect(cells[1].textContent).toContain(c.Machines);
      expect(cells[2].textContent).toBe(c.Aurora.Words);
      expect(cells[3].textContent).toBe(c.Asahi.Words);
      expect(row.querySelector("a")?.getAttribute("href")).toBe(resultTarget(c.FeatureHref));
      checkRunLinks(cells[4], c.Runs);
    }
  }
});

test("Data keeps every export, schema and upload limit", async () => {
  const { root, data } = await compare<"DataPage">("data", Data);
  const downloads = (page: Element) => [...page.querySelectorAll("tbody tr")].map(row =>
    [row.querySelector("a")?.getAttribute("href"), row.querySelector("a")?.textContent, row.lastElementChild?.textContent]);
  const files = ["reports.json", "reports.csv", "checks.csv", "matrix.json", "benchmarks.json", "performance.json", "aurora.json"];
  expect(downloads(root).map(([href, label]) => [href, label])).toEqual(files.map(name => ["/api/v1/" + name, name]));
  expect(root.querySelector(`a[href="${data.LicenseURL}"]`)?.textContent).toBe("CC0");
  expect(root.textContent).toContain("report schema v" + data.Schema);
  expect(root.textContent).toContain(data.UploadsPerHour + " an hour");
});

test("the public list and report show each handle state with its icon and words", async () => {
  const db = new DatabaseSync(join(labd.socket, "../../data/reports.db"));
  try {
    const icons = new Set<string>();
    for (const [state, words, signed, team, retired] of [
      ["none", "no handle", 0, 0, 0],
      ["not-validated", "not validated", 0, 0, 0],
      ["validated", "validated", 1, 1, 0],
      ["not-on-team", "not on M team", 1, 0, 0],
      ["retired", "retired", 0, 0, 1],
    ] as const) {
      const none = state === "none";
      db.prepare(`INSERT OR REPLACE INTO mac_handles(device_key,account_id,handle,signed_in,on_team,retired,updated_at)
        VALUES (?,?,?,?,?,?,?)`).run("d".padEnd(25, "0"), none ? null : 1, none ? null : "ada", signed, team, retired, Date.now() * 1000);
      const searchParams = Promise.resolve({});
      const list = await render(await Reports({ searchParams } as never));
      const detail = await render(await Report({ searchParams, params: Promise.resolve({ id: report }) } as never));
      for (const page of [list.querySelector("#report-" + report)!, detail]) {
        const badge = page.querySelector(`[data-handle-state="${state}"]`);
        expect(badge?.textContent).toBe((none ? "" : "@ada") + words);
        expect(badge?.querySelector("svg")).toBeTruthy();
        if (!none) icons.add(badge!.querySelector("svg")!.innerHTML);
        if (retired) expect(badge?.querySelector("span")?.className).toContain("text-muted-foreground");
      }
    }
    expect(icons.size).toBe(4);
  } finally {
    db.close();
  }
});

test("a candidate set keeps the meaning and confidence of every Verified result", async () => {
  const list = await compare<"CandidatesPage">("candidates", Candidates);
  const rows = (selector: string) => [...list.root.querySelectorAll(selector)].map(row =>
    [...row.querySelectorAll("td")].map(cell => cell.textContent));
  expect(rows("tr[id^=candidate-]")).toEqual(list.data.Sets!.map(s =>
    [s.Name, s.Latest, String(s.Runs), String(s.Verified), s.Models, s.Words + (s.Lab || "")]));
  expect(rows("tr[data-build]")).toEqual(list.data.Builds!.map(b => [
    b.Label + (b.Runtime ? " runtime " + b.Runtime : "") + (b.Built ? " · built " + b.Built : ""),
    b.Kernel || "–", b.Boot || "–", (b.Set || "unknown") + (b.SetSource === "packages" ? " (matched by package)" : ""),
    b.Latest, String(b.Runs), String(b.Verified), b.Models, b.Tools,
  ]));
  const { root, data } = await compare<"CandidatePage">("candidates/" + set, Candidate, { set });
  expect(data.Partials?.length).toBeGreaterThan(0);
  expect(data.Failures?.length).toBeGreaterThan(0);
  expect([...root.querySelectorAll("li[data-state]")].map(li =>
    [li.getAttribute("data-state"), li.textContent, li.querySelector("a")?.getAttribute("href")]))
    .toEqual([...data.Failures!, ...data.Partials!].map(f => [
      f.State, (data.Failures!.includes(f) ? f.Badge.Label + " " : "") + `${f.Model} (${f.Label}): ${f.FeatureName}, ${f.Summary}`,
      resultTarget(f.FeatureHref),
    ]));
  expect(data.Lab).toBeTruthy();
  expect(data.Matched).toHaveLength(1);
  for (const fact of [data.Name, data.Runs, data.VerifiedRuns, data.Lab]) expect(root.textContent).toContain(fact);
  expect(root.querySelector("#verdict")?.textContent).toBe(data.Words);
  expect(root.querySelector("#verdict")?.getAttribute("data-verdict")).toBe(data.Verdict);
  const runs = [...data.Reports!, ...data.Matched!];
  checkRuns(root, runs);
  for (const f of data.Matrix.Features ?? [])
    expect(root.querySelector(`th a[href="/results${f.Href}"]`)?.textContent).toBe(f.Name);
  const matrix = root.querySelectorAll("tbody tr:has(td[data-state])");
  const groups = byChip(data.Matrix.Groups ?? [], g => chipIn(`${g.Row.Name} ${g.Row.Meta}`)).flatMap(([, of]) => of);
  groups.forEach(({ Row }, i) => {
    for (const fact of [Row.Name, Row.Meta, Row.Build]) expect(matrix[i].querySelector("th")?.textContent).toContain(fact);
    expect([...matrix[i].querySelectorAll("td")].map(c => [c.dataset.state, c.title]))
      .toEqual(Row.Cells?.map(c => [c.State, c.Title]));
  });
  for (const s of data.Legend.States ?? [])
    expect(root.querySelector('[aria-label="Colour code"]')?.textContent).toContain(s.Glyph + " " + s.Words);
  expect(root.textContent).toContain("Solid once " + data.Legend.Agreement + " machines agree");
  expect(data.Tested).toBe(true);
  const cells = groups.flatMap(g => g.Row.Cells ?? []);
  expect(cells.length).toBeGreaterThan(0);
  squares(root, cells);
  expect(root.querySelector('[title^="A Verified run"]')).toBeTruthy();
});
