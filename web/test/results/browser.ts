import { detached, hydrated, oneVisible, readyMain } from "../ready";
import { records } from "../recorded";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Page } from "playwright-core";
import { expect } from "vitest";
import { admin, type Labd } from "../labd";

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
    db.prepare("INSERT INTO devices(id, name, secret_hash, data) VALUES (?, ?, '', ?)").run(mac.id, mac.name, JSON.stringify(mac));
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
      db.prepare("INSERT INTO jobs(id,device,created,state,data) VALUES (?, 'm2-max', ?, 'done', ?)").run(id, now, JSON.stringify(job));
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

export async function resultWrites(page: Page, guest: Page, at: (path: string) => string, labd: Labd) {
  const recorded = records(labd);
  const confirm = async (label: string, go: string) => {
    const first = await hydrated(page.getByRole("button", { name: label, exact: true }));
    await first.click();
    await page.getByRole("button", { name: go, exact: true }).click();
  };
  await confirm("Publish Compare c-private", "Publish it");
  await recorded("Publish Compare", "SELECT json_extract(data,'$.result.compare.published') IS NOT NULL FROM jobs WHERE id='c-private'");
  // The first press removes the button. Only the refreshed page has labd's publication time.
  await oneVisible(page.locator("main").getByText(/^Published /));
  await detached(page.locator('[data-step="Publish"]'));
  expect((await guest.goto(at("/compares/c-private")))?.status()).toBe(200);
  await page.goto(at("/results/reports"));
  for (const [act, go, status] of [["Hide", "Hide it", 404], ["Show", "Show it again", 200], ["Delete", "Delete for good", 404]] as const) {
    await confirm(`${act} report ${report}`, go);
    const check = act === "Delete" ? "NOT EXISTS(SELECT 1 FROM published.reports WHERE public_id=?)"
      : "SELECT (hidden_at IS NOT NULL)=" + Number(act === "Hide") + " FROM published.reports WHERE public_id=?";
    await recorded(act + " report", check, report);
    const row = page.locator(`#report-${report}`);
    if (status === 200) await oneVisible(row);
    else await detached(row);
    expect((await guest.goto(at(`/r/${report}`)))?.status()).toBe(status);
  }
  expect((await page.goto(at("/results/reports/" + report)))?.status()).toBe(404);
  await readyMain(page);
}

// Exercise the real page without changing the reports the other readers see.
export async function matrixWidths(page: Page, look: "heatmap" | "table") {
  const table = await oneVisible(page.locator(`#matrix table[data-look="${look}"]`));
  await hydrated(table.locator("[data-cell]").first());
  await table.evaluate(async (node: HTMLTableElement) => {
    const head = node.tHead!.rows[0];
    // The first chip's heading, then its first Mac.
    const macs = node.tBodies[1];
    const row = macs.rows[0];
    for (const tr of [head, row]) {
      while (tr.cells.length > 49) tr.deleteCell(-1);
      while (tr.cells.length < 49) tr.append(tr.cells[1].cloneNode(true));
    }
    head.cells[1].querySelector("a")!.textContent = "External display over a Thunderbolt connection";
    for (const body of Array.from(node.tBodies).slice(2)) body.remove();
    for (let i = 1; i < 40; i++) macs.append(row.cloneNode(true));
    await document.fonts.ready;
  });
  for (const width of [320, 1280, 1512, 1800, 2560, 5120]) {
    await page.setViewportSize({ width, height: 800 });
    const size = await table.evaluate(node => {
      const root = document.documentElement;
      const box = node.parentElement!;
      const panel = node.closest("#matrix")!.getBoundingClientRect();
      const label = node.querySelector("thead a")!;
      const widths = ["main h1", 'nav[aria-label="Results"]', 'main form[role="search"]']
        .map(selector => document.querySelector(selector)!.clientWidth);
      return {
        available: root.clientWidth, page: root.scrollWidth, widths,
        panel: panel.width, centre: panel.left + panel.right,
        scroll: box.scrollWidth - box.clientWidth,
        spare: box.clientWidth - node.getBoundingClientRect().width,
        clipped: label.scrollHeight > label.clientHeight,
      };
    });
    const where = look + " at " + width;
    const gutters = width === 320 ? 32 : 48;
    const column = Math.min(size.available, 1280) - gutters;
    expect(size.page, where).toBe(size.available);
    expect(size.widths, where).toEqual([column, column, column]);
    expect(size.centre, where).toBeCloseTo(size.available, 0);
    if (look === "heatmap" && width >= 1800) {
      expect(size.scroll, where).toBe(0);
      expect(Math.abs(size.spare), where).toBeLessThan(1);
      expect(size.clipped, where).toBe(false);
    } else {
      expect(size.panel, where).toBe(size.available - gutters);
      expect(size.scroll, where).toBeGreaterThan(0);
    }
  }
}
