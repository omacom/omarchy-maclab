import type { Locator, Page } from "playwright-core";
import { expect } from "vitest";
import { ask, type Labd } from "./labd";
import { fits, phone } from "./phone";
import { hidden, journal, report } from "./results/browser";
import { hydrated, readyMain } from "./ready";
import { checkPalette } from "./whole";

// Columns are signed out, no role, Volunteer, M team, Maintainer, Admin.
// A public detail may be missing even when its index asks for sign-in.
type Answer = "shown" | "missing" | "sign-in";
type Access = readonly [Answer, Answer, Answer, Answer, Answer, Answer];
const all = ["shown","shown","shown","shown","shown","shown"] as const;
const signed = ["sign-in","shown","shown","shown","shown","shown"] as const;
const own = ["sign-in","missing","shown","shown","shown","shown"] as const;
const team = ["sign-in","missing","missing","shown","shown","shown"] as const;
const staff = ["sign-in","missing","missing","missing","shown","shown"] as const;
const privateDetail = ["missing","missing","missing","missing","shown","shown"] as const;
const absent = ["missing","missing","missing","missing","missing","missing"] as const;
const protectedMiss = ["sign-in","missing","missing","missing","missing","missing"] as const;

// The last column names viewers whose page contents differ from Admin's.
// Every viewer also gets phone checks on redirects and denials that differ.
export const pages: [string, Access, number[]?][] = [
  ["/", all, [0,5,4,3,2]], ["/status", all, [0,5,4,3,2]], ["/terms", all],
  ["/sign-in", all, [0]], ["/me", signed, [5,4,3,2]], ["/people", staff, [2]],
  ["/lend", all, [0,5,4,3,2]], ["/lend/confirm", signed, [5,4,3,2]], ["/sign-in/mac/expired", signed],
  ["/my-macs", own, [4,3,2]], ["/fleet", own, [4,3,2]], ["/macs/vol-air", own, [4,3,2]],
  ["/macs/m1-pro", team, [3,2]], ["/jobs", team, [3,2]], ["/jobs/j-test", own, [4,3,2]],
  ["/jobs/missing", protectedMiss],
  ["/performance?set=bench-1", all, [0,5,4,3]], ["/performance/j314s/10c-16g?set=bench-1", all, [0,5,4,3]],
  ["/performance/missing/1c-1g", absent], ["/candidates", all], ["/candidates/edge-1", all], ["/candidates/missing", absent],
  ["/builds", staff, [2]], ["/builds/b1219-221030-9d8e", staff, [2]],
  ["/builds/sets", staff], ["/builds/sets/aurora-7.2-rc3", staff],
  ["/builds/missing", protectedMiss], ["/builds/sets/missing", protectedMiss],
  ["/boot", team, [3,2]], ["/releases?open=9.9", team, [3,2]],
  ["/results", all], ["/results?view=table", all], ["/results/models", all], ["/results/models/j416c", all],
  ["/results/features", all], ["/results/features/gpu", all], ["/results/gaps", all], ["/results/aurora", all],
  ["/results/data", all], ["/results/reports", all, [0,5,4,3]],
  [`/results/reports/${report}`, all, [0,5,4,3]], [`/r/${hidden}`, privateDetail],
  [`/reports/${hidden}`, privateDetail], [`/results/reports/${hidden}`, privateDetail],
  ["/compares/c-public", all, [0,5,4,3]], ["/results/compares", staff],
  ["/theme", all], ["/docs", all], ["/docs/kernels/boot-once", all], ["/docs/search", all],
  ["/results/compares/c-private", privateDetail],
];

export function answerFor(access: Access, viewer: number) {
  return access[viewer === 0 ? 0 : 6 - viewer];
}

export async function accessible(page: Page, where: string) {
  const issues = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: typeof import("axe-core") };
    const result = await axe.run(document, { resultTypes: ["violations"] });
    return result.violations.map(v => [v.id, v.nodes[0].target]);
  });
  expect.soft(issues, where).toEqual([]);
}

export async function walk(page: Page, at: (path: string) => string, viewer: number, labd: Labd) {
  const checked = new Set<string>();
  const manages = viewer === 1 || viewer === 2;
  const member = manages || viewer === 3;
  // Two tabs read the same session. Finish all reads before any writes.
  const other = await page.context().newPage();
  await other.setViewportSize(phone);
  async function visit(page: Page, [path, access, different]: typeof pages[number]) {
    const answer = answerFor(access, viewer);
    const where = `viewer ${viewer} ${path} (${answer})`;
    const response = await page.goto(at(path));
    expect(response?.status(), where).toBe(answer === "missing" ? 404 : 200);
    const url = new URL(page.url());
    if (answer === "sign-in") {
      expect(url.pathname, where).toBe("/sign-in");
      expect(url.searchParams.get("return"), where).toBe(path);
    } else if ((path === "/" || path === "/sign-in") && member) {
      expect(page.url(), where).toBe(at("/fleet?view=map"));
    } else if (path === "/my-macs" && member) expect(page.url()).toBe(at("/fleet?show=mine"));
    else if (path.endsWith(hidden)) expect(url.pathname).toBe("/results/reports/" + hidden);
    else if (path === "/compares/c-public") expect(url.pathname).toBe("/results/compares/c-public");
    else expect(url.pathname, where).toBe(path === "/sign-in" && viewer ? "/" : path.split("?")[0]);
    const main = await readyMain(page);
    if ((path === "/" || path === "/sign-in") && member) {
      // Next can stream a hidden copy during a redirect. Check the visible
      // map and measure contrast after the initial profile fade has settled.
      await hydrated(main.getByRole("region", { name: "Fleet map", exact: true }));
      await main.locator(".profile:visible").evaluateAll((profiles) =>
        Promise.allSettled(profiles.flatMap((profile) => profile.getAnimations().map((animation) => animation.finished))),
      );
    }
    const text = await main.innerText();
    expect(text, where).not.toContain("labd is not answering");
    if (answer === "missing") expect(text, where).toContain("Not found");
    if (answer === "sign-in") await main.getByRole("button", { name: "Sign in with GitHub" }).waitFor();
    const old = await main.locator("a[href]").evaluateAll(links => links.map(a => a.getAttribute("href"))
      .filter(href => href && /^\/(?:matrix|macs|benchmarks|gaps|aurora|data|(?:models|features|compares|reports)(?:\/[^/?#]+)?|r\/[^/?#]+)(?:[?#]|$)/.test(href)));
    expect.soft(old, where).toEqual([]);
    await accessible(page, where);
    if (viewer === 1 || answer !== answerFor(access, 1) || different?.includes(viewer)) await fits(page, where);
    if (path === "/results/compares/c-private") expect(await page.locator('[data-step="Publish"]').count()).toBe(Number(manages));
    if (answer !== "shown") return;
    await hydrated(main);
    const route = path.split("?")[0];
    // My Macs can redirect to /fleet?show=mine, which has cards instead.
    const rows = route === "/fleet" || route === "/jobs";
    if (rows) await hydrated(main.locator("table tbody tr").first());
    if (route === "/results") await hydrated(main.locator("table [data-cell]").first());
    await keyboardTables(main, where, rows);
    await checkPalette(page, viewer, checked, where);
    if (["/fleet","/macs/vol-air","/macs/m1-pro","/jobs","/jobs/j-test"].includes(path))
      await main.getByText(path === "/macs/m1-pro" ? "m1-pro" : "vol-air").filter({ visible: true }).first().waitFor({ timeout: 5000 });
    if (path.startsWith("/performance") || path.startsWith("/builds") || path.startsWith("/candidates") || path.startsWith("/releases") || path === "/boot") {
      expect(await page.locator("main h1:visible").count(), where).toBe(1);
      expect(await page.getByRole("main").getByRole("heading", { level: 1 }).count(), where).toBe(1);
    }
    if (path.startsWith("/performance?")) {
      expect(text, where).toContain("90");
      expect(text.includes("Each Mac against macOS"), where).toBe(member);
      expect(text.includes("Rerun Performance on lent-mac"), where).toBe(manages);
      if (!member) expect(await page.content(), where).not.toContain("lent-mac");
    }
    if (path.startsWith("/releases")) expect(text, where).toContain("Record qualified");
    if (path === "/results/reports") {
      expect(await page.locator("#all-reports").count()).toBe(Number(manages));
      expect(await page.locator("#report-" + report).innerText()).toContain("verified");
      const href = await page.locator('a[href^="/api/v1/reports.json"]').first().getAttribute("href");
      expect((await ask(labd.socket, href!)).status).toBe(200);
    }
    if (path === "/results/reports/" + report) expect(text).not.toContain("grace");
    if (path === "/compares/c-public") expect((await main.textContent())?.includes(journal)).toBe(manages);
  }

  // Keep the last page (the private Compare) open for the Admin.
  async function read(tab: Page, offset: number) {
    for (let i = offset; i < pages.length; i += 2) await visit(tab, pages[i]);
  }
  await Promise.all([read(page, (pages.length - 1) % 2), read(other, pages.length % 2)]);
  await other.close();
}

// Keep the traversal in the page. Ordinary links and controls must accept
// focus and be in the tab order. Only the matrix uses one tab stop for many
// cells, so reach every other cell through its existing keyboard handler.
async function keyboardTables(main: Locator, where: string, rows: boolean) {
  const faults = await main.evaluate((main, rows) => {
    const problems: string[] = [];
    const key = (name: string) => document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    for (const table of main.querySelectorAll("table")) {
      const menus = [...table.querySelectorAll<HTMLDetailsElement>("details:not([open])")];
      for (const menu of menus) menu.open = true;
      const controls = table.querySelectorAll<HTMLElement>("a[href],button,input,select,textarea,summary,[role=button],[tabindex]");
      for (const el of controls) {
        if (el.hasAttribute("data-cell") || el.matches(":disabled") || !el.checkVisibility({ visibilityProperty: true })) continue;
        el.focus({ preventScroll: true });
        if (el.tabIndex < 0 || document.activeElement !== el)
          problems.push(el.ariaLabel || el.textContent?.trim().slice(0, 80) || el.tagName);
      }
      for (const menu of menus) menu.open = false;
      const cells = [...table.querySelectorAll<HTMLElement>("[data-cell]")];
      if (cells.length) {
        const stops = cells.filter(c => c.tabIndex === 0);
        if (stops.length !== 1) problems.push("matrix tab stops: " + stops.length);
        stops[0]?.focus({ preventScroll: true });
        for (const [i, cell] of cells.entries()) {
          if (i && cell.dataset.cell?.endsWith(":0")) {
            key("Home");
            key("ArrowDown");
          } else if (i) key("ArrowRight");
          if (document.activeElement !== cell) problems.push("matrix " + cell.dataset.cell);
        }
      }
      const links = table.querySelectorAll<HTMLAnchorElement>('tbody tr td:first-child > a[href^="/fleet?"], tbody tr td:first-child > a[href^="/jobs/"]');
      if (links.length > 1 && rows) {
        links[0].focus({ preventScroll: true });
        key("ArrowDown");
        if (document.activeElement !== links[1]) problems.push("ArrowDown");
        key("ArrowUp");
        if (document.activeElement !== links[0]) problems.push("ArrowUp");
      }
    }
    (document.activeElement as HTMLElement)?.blur();
    return problems;
  }, rows);
  expect.soft(faults, where).toEqual([]);
}
