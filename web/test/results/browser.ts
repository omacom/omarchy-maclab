import { fits, phone } from "../phone";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Page } from "playwright-core";
import { expect } from "vitest";
import { admin, ask, type Labd } from "../labd";

const repo = join(import.meta.dirname, "../../..");
export const journal = "candidate boot test line";
export const report = "run000000000000000000001";
export const hidden = "run000000000000000000002";
const volunteer = { account: 1011, handle: "selma" };
const team = { account: 1012, handle: "margaret" };
const maintainer = { account: 1013, handle: "ravi" };
export const resultReaders = [{ account: 1010, handle: "edith" }, volunteer, team, maintainer];

// labd loads enrolled Macs at startup. Give it one offline Volunteer Mac.
export function prepareResults(data: string, ready: boolean) {
  if (ready) return;
  const db = new DatabaseSync(join(data, "labd.db"));
  try {
    const mac = { id: "d-results", name: "results-mac", kind: "volunteer", volunteer_id: volunteer.account, state: "offline" };
    db.prepare("INSERT INTO devices VALUES (?, ?, '', ?)").run(mac.id, mac.name, JSON.stringify(mac));
  } finally {
    db.close();
  }
}

export function seed(labd: Labd) {
  const data = join(labd.socket, "../../data");
  const db = new DatabaseSync(join(data, "labd.db"));
  const runs = new DatabaseSync(join(data, "reports.db"));
  try {
    const now = Date.now();
    for (const person of resultReaders) {
      db.prepare("INSERT INTO people (account_id,handle,added,maintainer,m_team) VALUES (?,?,?,?,?)")
        .run(person.account, person.handle, now, Number(person === maintainer), Number(person === team));
    }
    const body = readFileSync(join(repo, "schema/golden/m2-max-converged.json"), "utf8");
    for (const id of [report, hidden]) {
      runs.prepare(`INSERT INTO reports (public_id,deletion_token_digest,schema_version,body,created_at,updated_at,
        hidden_at,verified,machine_id,handle,account_id) VALUES (?, '', 1, ?, ?, ?, ?, 1, 'sample', 'grace', 1002)`)
        .run(id, body, now * 1000, now * 1000, id === hidden ? now * 1000 : null);
    }
    const compare = { before: "set-41", after: "set-42", tier: "quick" };
    const sides = [{ side: "B", set: compare.after, journal }];
    for (const id of ["c-public", "c-private"]) {
      const published = id === "c-public" ? new Date().toISOString() : undefined;
      const job = { id, spec: { device: "m2-max", compare }, state: "done", result: { compare: { ...compare, sides, published } } };
      db.prepare("INSERT INTO jobs VALUES (?, 'm2-max', ?, 'done', ?)").run(id, now, JSON.stringify(job));
    }
  } finally {
    db.close();
    runs.close();
  }
}

export function resultAccount(who: typeof admin) {
  const roles = ["Signed in, no role", "External volunteer", "M team member", "Maintainer", "Admin"];
  const role = roles[[...resultReaders, admin].indexOf(who)];
  return `Account for @${who.handle} · ${role} ·`;
}

export async function resultsInBrowser(
  labd: Labd, at: (path: string) => string, newBrowser: () => Promise<Page>,
  signIn: (page: Page, who: { handle: string }) => Promise<void>,
) {
  const guest = await newBrowser();
  for (const who of [undefined, ...resultReaders, admin]) {
    const page = who ? await newBrowser() : guest;
    if (who) {
      await signIn(page, who);
      await page.locator("header").getByRole("button", { name: resultAccount(who) }).waitFor();
    }
    if (who === admin) await page.setViewportSize(phone);
    const manages = who === maintainer || who === admin;
    const visit = async (path: string, status = 200) => {
      const response = await page.goto(at(path));
      expect(response?.status(), `${who?.handle ?? "visitor"} ${path}`).toBe(status);
      if (status === 200) {
        await page.locator("main h1").first().waitFor();
        await page.evaluate(axe.source);
        const issues = await page.evaluate(async () => {
          const result = await (window as unknown as { axe: typeof axe }).axe.run(document, {
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
          });
          return result.violations.map((v) => [v.id, v.nodes[0].target]);
        });
        expect.soft(issues, path).toEqual([]);
        if (who === admin) await fits(page, path);
      }
    };
    for (const part of ["", "?view=table", "/models", "/models/j416c", "/features", "/features/gpu", "/gaps", "/aurora", "/data", "/reports"]) {
      await visit(`/results${part}`);
    }
    expect(await page.locator("#all-reports").count()).toBe(Number(manages));
    expect(await page.locator(`#report-${report}`).innerText()).toContain("verified");
    const href = await page.locator('a[href^="/api/v1/reports.json"]').first().getAttribute("href");
    expect((await ask(labd.socket, href!)).status).toBe(200);
    await visit(`/results/reports/${report}`);
    expect(await page.locator("main").innerText()).not.toContain("grace");
    for (const prefix of ["/r", "/reports", "/results/reports"]) {
      await visit(`${prefix}/${hidden}`, manages ? 200 : 404);
      expect(new URL(page.url()).pathname).toBe(`/results/reports/${hidden}`);
    }
    await visit("/compares/c-public");
    expect((await page.locator("main").textContent())?.includes(journal)).toBe(manages);
    expect(new URL(page.url()).pathname).toBe("/results/compares/c-public");
    if (who) await visit("/results/compares", manages ? 200 : 404);
    await visit("/results/compares/c-private", manages ? 200 : 404);
    expect(await page.locator('[data-step="Publish"]').count()).toBe(Number(manages));
    if (who !== admin) continue;
    const confirm = async (label: string, go: string) => {
      await page.getByRole("button", { name: label, exact: true }).click();
      await page.getByRole("button", { name: go, exact: true }).click();
    };
    await confirm("Publish Compare c-private", "Publish it");
    // The first press removes the button. Only the refreshed page has labd's publication time.
    await page.locator("main").getByText(/^Published /).waitFor();
    await page.locator('[data-step="Publish"]').waitFor({ state: "detached" });
    expect((await guest.goto(at("/compares/c-private")))?.status()).toBe(200);
    await page.goto(at("/results/reports"));
    for (const [act, go, status] of [["Hide", "Hide it", 404], ["Show", "Show it again", 200], ["Delete", "Delete for good", 404]] as const) {
      await confirm(`${act} report ${report}`, go);
      await page.locator(`#report-${report}`).waitFor({ state: status === 200 ? "visible" : "detached" });
      expect((await guest.goto(at(`/r/${report}`)))?.status()).toBe(status);
    }
    await visit(`/results/reports/${report}`, 404);
  }
}
