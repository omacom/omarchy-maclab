import { createHmac, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth/auth";
import { proxy } from "@/proxy";
import { callLabd, unreachable } from "@/lib/labd/client";
import { signIn } from "@/lib/labd/sessions";
import { currentViewer } from "@/lib/labd/viewer";
import { journal, hidden, prepareResults, report, resultReaders, seed } from "./browser";
import { render, violations, notFound } from "./render";
import Matrix from "@/app/(lab)/results/page";
import Models from "@/app/(lab)/models/page";
import Model from "@/app/(lab)/models/[board]/page";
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

let from = new Headers();
vi.mock("next/headers", () => ({ headers: async () => from }));
const sessions = new Map<number, string>();
let labd: Labd;
beforeAll(async () => {
  labd = await startLabd(prepareResults);
  seed(labd);
  const dir = dirname(labd.keyFile);
  writeFileSync(join(dir, "auth-secret"), randomBytes(32).toString("base64"), { mode: 0o600 });
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  vi.stubEnv("LAB_WEB_SECRETS", dir);
  vi.stubEnv("LAB_WEB_AUTH_DB", join(dir, "data", "auth.db"));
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
  from = new Headers();
  if (person) {
    const { account, handle } = person;
    if (!sessions.has(account)) {
      const ctx = await (await auth()).$context;
      const result = await signIn(account, handle, async () => {
        const user = await ctx.internalAdapter.createUser(
          { name: handle, email: `${account}@github.invalid`, emailVerified: false },
          { method: "oauth", oauth: { providerId: "github" } },
        );
        await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "github", accountId: String(account) });
        return ctx.internalAdapter.createSession(user.id);
      });
      if (!result.ok) throw new Error("Sign-in refused");
      const token = result.session.token;
      const mac = createHmac("sha256", ctx.secret).update(token).digest("base64");
      sessions.set(account, `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${token}.${mac}`)}`);
    }
    from.set("cookie", sessions.get(account)!);
  }
  return currentViewer();
}

async function throughProxy(path: string) {
  const response = await proxy(new NextRequest(`https://lab.omarchy-mac.org${path}`, { headers: from }));
  return response.headers.get("x-middleware-rewrite") ? "missing" : "render";
}

const roles = ["Signed out", "Signed in, no role", "External volunteer", "M team member", "Maintainer", "Admin"];
test.each(roles)("Results for %s", async (role) => {
  const viewer = await as([...resultReaders, admin][roles.indexOf(role) - 1]);
  expect(await callLabd(viewer, "GET /api/me", {})).toMatchObject({ ok: true, data: { role } });
  const manages = role === "Maintainer" || role === "Admin";
  const path = `/results/reports/${hidden}`;
  expect(await throughProxy(path)).toBe(manages ? "render" : "missing");
  expect(await throughProxy("/results/reports/missing")).toBe("missing");
  vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket + ".down");
  try {
    expect(await throughProxy(path)).toBe("render");
    await expect(render(Report, { params: { id: hidden } })).rejects.toThrow(unreachable);
  } finally {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
  }

  const reports = await callLabd(viewer, "GET /api/results/reports", {});
  if (!reports.ok) throw new Error("No report list");
  expect(JSON.stringify(reports.data.Reports)).not.toContain(hidden);
  const one = await callLabd(viewer, "GET /api/results/reports/{id}", { params: { id: hidden } });
  if (manages) {
    expect(reports.data.Every?.Rows).toContainEqual(expect.objectContaining({ PublicID: hidden, Hidden: true }));
    expect(one).toMatchObject({ ok: true, data: { PublicID: hidden, Hidden: true } });
  } else {
    expect(reports.data).not.toHaveProperty("Every");
    expect(JSON.stringify(reports.data)).not.toContain(hidden);
    expect(one).toMatchObject({ ok: false, refusal: { status: 404 } });
  }
  const check = async (page: Parameters<typeof render>[0], params = {}) => {
    const result = await render(page, { params });
    expect(await violations(result.dom), page.name).toEqual([]);
    return result;
  };
  for (const page of [Matrix, Models, Features, Gaps, Data, Aurora]) await check(page);
  const lineup = await render(Models, { search: { view: "testing", gaps: "1", as: "maintainer" } });
  expect(lineup.text.includes("Show all")).toBe(viewer.signedIn);
  if (!viewer.signedIn) {
    expect(lineup.text).not.toMatch(/needs? testing/);
    expect(lineup.document.querySelector("#model-j416c")).toBeTruthy();
  }
  await check(Model, { board: "j416c" });
  await check(Feature, { id: "gpu" });
  const list = await check(Reports);
  expect(!!list.document.querySelector("#all-reports")).toBe(manages);
  expect(list.document.querySelector(`#report-${report}`)?.textContent).toContain("verified");
  const detail = await check(Report, { id: report });
  expect(detail.text).not.toContain("grace");
  expect(detail.document.querySelector("a[href^='/results/features/']")).not.toBeNull();
  const published = await check(Compare, { id: "c-public" });
  expect(published.html.includes(journal)).toBe(manages);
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

test("a report uses the catalogue words labd sent for unclaimed hardware", async ({ onTestFinished }) => {
  const answer = await callLabd(await as(), "GET /api/results/reports/{id}", { params: { id: report } });
  if (!answer.ok || !answer.data.Inventory) throw new Error("Missing report inventory");
  answer.data.Inventory.Unknown = [{
    Compatible: "sample", Nodes: "1 node", Outcome: "unknown-hardware",
    OutcomeWords: "unrecognised by the catalogue", Feature: "", Layer: "",
  }];
  const { catalogueReport } = await import("@/lib/results/report");
  const data = await import("@/app/(lab)/results/reports/[id]/data");
  const loadReport = vi.spyOn(data, "load").mockResolvedValueOnce(catalogueReport(answer.data));
  onTestFinished(() => { loadReport.mockRestore(); });
  const page = await render(Report, { params: { id: report } });
  expect(page.document.querySelector("#inventory li")?.textContent).toContain("unrecognised by the catalogue");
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
  await as(resultReaders[0]);
  expect(await actOnReport(report, "hide", false)).toEqual({ refused: "@edith is signed in with no role in the lab; this needs a Maintainer" });
  await as(resultReaders[1]);
  expect(await actOnReport(report, "hide", false)).toEqual({ refused: "@selma lends a Mac and sees their own Macs; this needs a Maintainer" });
  await as(resultReaders[2]);
  expect(await actOnReport(report, "hide", false)).toEqual({ refused: "@margaret is an M team member; this needs a Maintainer" });
  await as(resultReaders[3]);
  expect(await actOnReport(report, "hide", false)).toEqual({ done: true });
  await as();
  await notFound(Report, { params: { id: report } });
  await as(admin);
  expect(await actOnReport(report, "show", false)).toEqual({ done: true });
  await as();
  const old = await proxy(new NextRequest("https://lab.omarchy-mac.org/compares/c-private"));
  expect(old.status).toBe(307);
  const path = new URL(old.headers.get("location")!).pathname;
  expect(path).toBe("/results/compares/c-private");
  expect(await throughProxy(path)).toBe("missing");
  await as(resultReaders[3]);
  expect(await publishCompare("c-private")).toEqual({ done: true });
  await as();
  expect(await throughProxy(path)).toBe("render");
  const published = await render(Compare, { params: { id: "c-private" } });
  expect(published.text).toContain("Published ");
  expect(published.html).not.toContain(journal);
  await as(admin);
  expect(await actOnReport(report, "delete", false)).toEqual({ asked: "Delete this report and its evidence for good" });
  await as();
  await render(Report, { params: { id: report } });
  await render(Compare, { params: { id: "c-private" } });
  await as(admin);
  expect(await actOnReport(report, "delete", true)).toEqual({ done: true });
  await notFound(Report, { params: { id: report } });
});
