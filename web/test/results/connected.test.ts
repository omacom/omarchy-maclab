import { callLabd } from "@/lib/labd/client";
import { signIn } from "@/lib/labd/sessions";
import { currentViewer, signedOut, type Viewer } from "@/lib/labd/viewer";
import { hidden, prepareResults, report, resultReaders, seed } from "./browser";
import { render, violations, notFound } from "./render";
import Matrix from "@/app/(lab)/results/page";
import Models from "@/app/(lab)/results/models/page";
import Model from "@/app/(lab)/results/models/[board]/page";
import Features from "@/app/(lab)/results/features/page";
import Feature from "@/app/(lab)/results/features/[id]/page";
import Gaps from "@/app/(lab)/results/gaps/page";
import Data from "@/app/(lab)/results/data/page";
import Aurora from "@/app/(lab)/results/aurora/page";
import Reports from "@/app/(lab)/results/reports/page";
import Report from "@/app/(lab)/results/reports/[id]/page";
import Compares from "@/app/(lab)/results/compares/page";
import Compare from "@/app/(lab)/results/compares/[id]/page";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { admin, ask, startLabd, type Labd } from "../labd";
import { load } from "@/app/(lab)/results/data";
import { actOnReport, publishCompare } from "@/app/(lab)/results/actions";
import { notFoundAhead } from "@/lib/not-found";
import { webHref } from "@/lib/results/href";

vi.mock("@/lib/labd/viewer", async (original) => ({
  ...await original<typeof import("@/lib/labd/viewer")>(),
  currentViewer: vi.fn(async () => ({ signedIn: false })),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
let labd: Labd;
beforeAll(async () => {
  labd = await startLabd(prepareResults);
  seed(labd);
  vi.stubEnv("LAB_WEB_PASS_KEY", labd.keyFile);
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
}, 120_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await labd?.stop();
});

test("the matrix asks labd for the grouping, ignoring a played viewer and error", async () => {
  expect((await load({ group: "build", as: "maintainer", fixture: "error" }))?.Group).toBe("build");
  expect(await notFoundAhead("/results")).toBeUndefined();
  expect(await notFoundAhead("/results/reports/missing")).toBe("lab");
});

test("the old short link opens the report and leaves deletion to labd", () => {
  expect(webHref("/r/abc")).toBe("/results/reports/abc");
  expect(webHref("/reports/abc/deletion")).toBe("/reports/abc/deletion");
});

test("a signed-out write goes to sign-in", async () => {
  for (const act of ["hide", "show", "delete"] as const)
    await expect(actOnReport("missing", act, false)).rejects.toMatchObject({ digest: expect.stringContaining("/sign-in") });
  await expect(publishCompare("missing")).rejects.toMatchObject({ digest: expect.stringContaining("/sign-in") });
});

test("the public Reports and Aurora pages carry labd's filters and source", async () => {
  const reports = await import("@/app/(lab)/results/reports/data");
  const aurora = await import("@/app/(lab)/results/aurora/data");
  expect((await reports.load({}))?.Bar.Action).toBe("/reports");
  expect((await aurora.load({}))?.Package).toBe("linux-aurora");
});

async function as(person?: { account: number; handle: string }) {
  let viewer: Viewer = signedOut;
  if (person) {
    const result = await signIn(person.account, person.handle, async () => ({
      signedIn: true as const, account: person.account, session: `results-${person.account}`, sessionBegan: new Date(),
    }));
    if (!result.ok) throw new Error("Sign-in refused");
    viewer = result.session;
  }
  vi.mocked(currentViewer).mockResolvedValue(viewer);
  return viewer;
}

const roles = ["Signed out", "Signed in, no role", "External volunteer", "M team member", "Maintainer", "Admin"];
test.each(roles)("Results for %s", async (role) => {
  const viewer = await as([...resultReaders, admin][roles.indexOf(role) - 1]);
  expect(await callLabd(viewer, "GET /api/me", {})).toMatchObject({ ok: true, data: { role } });
  const manages = role === "Maintainer" || role === "Admin";
  const check = async (page: Parameters<typeof render>[0], params = {}) => {
    const result = await render(page, { params });
    expect(await violations(result.dom), page.name).toEqual([]);
    return result;
  };
  for (const page of [Matrix, Models, Features, Gaps, Data, Aurora]) await check(page);
  await check(Model, { board: "j416c" });
  await check(Feature, { id: "gpu" });
  const list = await check(Reports);
  expect(!!list.document.querySelector("#all-reports")).toBe(manages);
  expect(list.document.querySelector(`#report-${report}`)?.textContent).toContain("verified");
  const detail = await check(Report, { id: report });
  expect(detail.text).not.toContain("grace");
  expect(detail.document.querySelector("a[href^='/results/features/']")).not.toBeNull();
  await check(Compare, { id: "c-public" });
  if (manages) {
    await check(Compares);
    await check(Report, { id: hidden });
    const privatePage = await check(Compare, { id: "c-private" });
    expect(privatePage.document.querySelector('[data-step="Publish"]')).not.toBeNull();
  } else {
    await notFound(Report, { params: { id: hidden } });
    await notFound(Compare, { params: { id: "c-private" } });
    if (viewer.signedIn) await notFound(Compares);
    else await expect(render(Compares)).rejects.toMatchObject({ digest: expect.stringContaining("/sign-in") });
  }
}, 60_000);

test("each data download opens directly on labd and Aurora names the run behind its figures", async () => {
  await as();
  const data = await render(Data);
  const downloads = data.document.querySelectorAll("a[href^='/api/v1/']");
  expect(downloads).toHaveLength(7);
  for (const a of downloads) {
    const path = a.getAttribute("href")!;
    expect((await ask(labd.socket, path)).status, path).toBe(200);
  }
  const aurora = await render(Aurora);
  expect(aurora.document.querySelector<HTMLAnchorElement>(`a[href="/results/reports/${report}"]`)?.title).toContain("linux-aurora");
  expect(aurora.document.querySelector('a[href="https://github.com/omacom/linux"]')).not.toBeNull();
});

test("the two matrix views link the same results to their runs", async () => {
  const cells = async (view: string) => {
    const page = await render(Matrix, { search: { view } });
    return Array.from(page.document.querySelectorAll("[data-cell]"), (cell) =>
      [cell.getAttribute("data-state"), cell.textContent, cell.getAttribute("href")]);
  };
  const heat = await cells("heatmap");
  expect(heat.some(([, , href]) => href === `/results/reports/${report}`)).toBe(true);
  expect(await cells("table")).toEqual(heat);
});

test("writes change what labd shows, and Delete first asks in labd's words", async () => {
  await as(resultReaders[2]);
  expect(await actOnReport(report, "hide", false)).toHaveProperty("refused");
  await as(resultReaders[3]);
  expect(await actOnReport(report, "hide", false)).toEqual({ done: true });
  await as();
  await notFound(Report, { params: { id: report } });
  await as(admin);
  expect(await actOnReport(report, "show", false)).toEqual({ done: true });
  expect(await publishCompare("c-private")).toEqual({ done: true });
  expect(await actOnReport(report, "delete", false)).toEqual({ asked: "Delete this report and its evidence for good" });
  await as();
  await render(Report, { params: { id: report } });
  await render(Compare, { params: { id: "c-private" } });
  await as(admin);
  expect(await actOnReport(report, "delete", true)).toEqual({ done: true });
  await notFound(Report, { params: { id: report } });
});
