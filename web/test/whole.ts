import { hydrated, searchShortcut } from "./ready";
import { closed, free, held, proved, publishedJob, records, requestState, rerunQueued } from "./recorded";
import { fits } from "./phone";
import type { Locator, Page } from "playwright-core";
import { expect, vi } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { noRole, team, volunteer } from "./perf-browser";
import { simulatedMac, type Labd } from "./labd";

type Address = (path: string) => string;

// A streamed part can briefly share an id with the content it replaces.
export async function oneVisible(locator: Locator) {
  await vi.waitFor(async () => {
    expect(await locator.count()).toBe(1);
    expect(await locator.isVisible()).toBe(true);
  }, { timeout: 30_000 });
  return locator;
}

export async function checkPalette(page: Page, viewer: number, checked: Set<string>, where: string) {
  const staff = viewer === 1 || viewer === 2;
  const team = staff || viewer === 3;
  const actions = await page.evaluate(() => {
    const controls = document.querySelectorAll<HTMLElement>("main button, main summary, aside[aria-label='Changed terms'] button");
    return [...controls].filter(el => el.checkVisibility({ visibilityProperty: true }) &&
      !el.matches(":disabled") && !el.closest("[inert],[aria-disabled=true],[aria-hidden=true],[hidden]"))
      .map(el => (el.ariaLabel || el.textContent || "").trim().replace(/\s+/g, " "));
  });
  if (new URL(page.url()).pathname.startsWith("/docs")) {
    // Docs has its own search, with no account or lab records.
    await searchShortcut(page, "Meta+k", page.locator('header input[type="search"]:focus'));
    expect(await page.locator("dialog a").count(), where).toBe(0);
    await page.keyboard.press("Escape");
    return;
  }
  await searchShortcut(page, "Meta+k", page.locator("dialog[open]"));
  const palette = await page.waitForFunction(() => {
    const dialog = document.querySelector("dialog[open]");
    if (!dialog?.querySelector("input[type=search]") || dialog.textContent?.includes("Looking up records…")) return;
    return {
      paths: [...dialog.querySelectorAll("a")].map(a => a.getAttribute("href")!),
      offered: [...dialog.querySelectorAll("[data-command]")].map(el => el.textContent!),
    };
  }, undefined, { timeout: 5000 });
  const { paths, offered } = (await palette.jsonValue())!;
  await palette.dispose();
  for (const label of actions) {
    expect(label, where).not.toBe("");
    expect(offered.some(word => word === label || word.startsWith(label + " · ")), where + " needs " + label).toBe(true);
  }
  if (viewer) expect(offered, where).toContain("Sign out");
  const allowed = ["/", "/status", "/terms", "/lend", "/performance", "/candidates", "/results",
    ...["models","features","gaps","aurora","reports","data"].map(key => "/results/" + key),
    ...(viewer ? ["/me", "/lend/confirm"] : ["/sign-in"]),
    ...(team ? ["/jobs", "/fleet", "/releases", "/boot"] : []),
    ...(staff ? ["/builds", "/builds/sets", "/people", "/results/compares"] : [])];
  if (viewer === 4) allowed.push("/my-macs");
  const record = /^\/(?:jobs|macs|builds)\/(?!sets$)[^/?#]+$|^\/people\?open=\d+$/;
  expect(paths.filter(path => !record.test(path)).sort(), where).toEqual(allowed.sort());
  // The two tabs share a viewer and the records do not change during the walk.
  // Ask the web once per distinct record, even for links outside the page list.
  const fresh = paths.filter(path => record.test(path) && !checked.has(path));
  for (const path of fresh) checked.add(path);
  if (fresh.length) {
    const refused = await page.evaluate(async paths => {
      const answers = await Promise.all(paths.map(async path => {
        const response = await fetch(path, { redirect: "manual" });
        await response.body?.cancel();
        return response.status === 200 ? null : path;
      }));
      return answers.filter(Boolean);
    }, fresh);
    expect(refused, where).toEqual([]);
  }
  expect(paths.includes("/macs/m1-pro")).toBe(team);
  expect(paths.includes("/jobs/j-test")).toBe(team || viewer === 4);
  expect(paths.some(path => path?.startsWith("/people?"))).toBe(staff);
  await page.keyboard.press("Escape");
}

async function focused(button: Locator) {
  await button.waitFor();
  await expect.poll(() => button.evaluate(el => el === document.activeElement)).toBe(true);
  expect(await button.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return getComputedStyle(el).outlineStyle !== "none" &&
      el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  })).toBe(true);
}

export async function followAndReset(page: Page, at: Address, labd: Labd) {
  const recorded = records(labd);
  await page.goto(at("/jobs"));
  await page.getByRole("link", { name: "j-test", exact: true }).press("Enter");
  await page.waitForURL(at("/jobs/j-test"));
  await page.getByLabel("Log lines").waitFor();
  await fits(page, "follow job");
  await confirmFleet(page, "Publish report for job j-test", "Publish report");
  await recorded("Publish report for j-test", publishedJob);
  await page.getByRole("link", { name: "the report", exact: true }).waitFor();
  await page.goto(at("/fleet"));
  const menu = page.locator('summary[aria-label="What to do with m1-pro"]');
  await menu.press("Enter");
  const reset = page.getByRole("button", { name: "Hard reset m1-pro", exact: true });
  await reset.waitFor();
  await fits(page, "open Fleet menu");
  await reset.press("Enter");
  const confirm = page.getByRole("group", { name: "Confirm: Hard reset m1-pro" });
  await focused(confirm.getByRole("button", { name: "Hard reset m1-pro" }));
  await fits(page, "confirm reset");
  await page.keyboard.press("Escape");
  await focused(reset);
  await page.keyboard.press("Escape");
  await focused(menu);
  await searchShortcut(page, "Meta+k", page.locator("dialog[open]"));
  await page.getByRole("searchbox").fill("Hard reset m1-pro");
  await page.keyboard.press("Enter");
  await focused(confirm.getByRole("button", { name: "Hard reset m1-pro" }));
  expect(labd.resets()).toBe(0);
  await page.keyboard.press("Enter");
  await expect.poll(labd.resets).toBe(1);
  await recorded("Hard reset", "SELECT json_extract(data,'$.state')='recovering' FROM devices WHERE name='m1-pro'");
}

// The second question must receive the keyboard before the write.
async function twice(first: Locator) {
  await first.press("Enter");
  await first.page().getByRole("button", { name: "Leave it as it is", exact: true }).waitFor({ timeout: 5000 });
  const question = first.page().locator('button[data-variant="destructive"]:focus');
  await question.waitFor({ timeout: 5000 });
  await question.press("Enter");
}

export async function personalWrites(page: Page, at: Address, viewer: number, labd: Labd, drop: () => void, writes: readonly string[]) {
  const recorded = records(labd);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  if (viewer === 5) {
    await page.goto(at("/lend"));
    await requestToLend(page, labd);
    await twice(button("Withdraw"));
    await recorded("Withdraw", requestState, "withdrawn");
    await button("Send a Request to lend").waitFor();
    const cut = Date.now() * 1000;
    await page.goto(at("/me"));
    await twice(button("End all access"));
    await recorded("End all access", "SELECT sessions_from >= ? FROM people WHERE account_id=3005", cut);
    await page.locator("header").getByRole("link", { name: "Sign in", exact: true }).waitFor();
  }
  if (viewer === 4) {
    await recorded("vol-air starts at Always", "SELECT json_extract(data,'$.window_wanted.rules[0]')='always' FROM devices WHERE name='vol-air'");
    await page.goto(at("/my-macs"));
    await button("Accept").click();
    await recorded("Accept terms", "SELECT length(json_extract(data,'$.terms_sha256'))=64 FROM devices WHERE name='vol-air'");
    await button("Accept").waitFor({ state: "hidden" });
    const card = page.getByRole("region", { name: "What you do to vol-air" });
    const act = (name: string) => card.getByRole("button", { name, exact: true });
    for (const [start, end, field] of [["Pause", "Resume", "site_pause"], ["Limit to Qualification", "Remove limit", "limited"]]) {
      const mark = `SELECT json_extract(data,'$.${field}') IS NOT NULL FROM devices WHERE name='vol-air'`;
      await twice(act(start));
      await recorded(start, mark);
      await act(end).press("Enter");
      await recorded(end, "NOT (" + mark + ")");
      await act(start).waitFor();
    }
    const availability = page.getByRole("region", { name: "Availability window of vol-air" });
    const closedChoice = availability.getByRole("radio", { name: "Closed" });
    await closedChoice.check();
    await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" && response.url() === page.url()),
      availability.getByRole("button", { name: "Save" }).click(),
    ]);
    await page.reload();
    expect(await closedChoice.isChecked()).toBe(true);
    await recorded("Volunteer set Closed", closed);
    const setup = page.getByRole("region", { name: "macOS set-up of vol-air" });
    await setup.getByRole("button", { name: "Set up macOS" }).click();
    await recorded("Set up macOS", "EXISTS(SELECT 1 FROM json_each(macos_runs(),'$.tokens') WHERE json_extract(value,'$.mac')='vol-air')");
    await setup.getByRole("button", { name: "I have copied it" }).click();
  }
  if (viewer === 3) {
    await recorded("a free m1-pro before Take a Lease", free);
    const fleet = await page.context().newPage();
    await fleet.goto(at("/fleet"));
    const live = fleet.getByRole("status", { name: "Live", exact: true });
    await live.waitFor();
    const row = await oneVisible(fleet.locator("#mac-m1-pro"));
    const holder = row.getByText("You", { exact: true });
    expect(await holder.count()).toBe(0);
    const documentStart = await fleet.evaluate(() => performance.timeOrigin);
    await page.goto(at("/macs/m1-pro"));
    await button("Take a Lease on m1-pro").first().click();
    await recorded("Take a Lease", held);
    await holder.waitFor({ timeout: 5000 });
    drop();
    await fleet.getByRole("status", { name: "Reconnecting" }).waitFor({ timeout: 5000 });
    await live.waitFor({ timeout: 15000 });
    await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" && response.url() === page.url()),
      button("Renew the Lease on m1-pro").first().click(),
    ]);
    await recorded("Renew the Lease", "EXISTS(SELECT 1 FROM lease_record WHERE mac='m1-pro' AND event='renewed' AND account_id=8102)");
    await page.goto(at("/boot?mac=m1-pro"));
    await page.locator('input[name="kernel"][value="current"]').check();
    await button("Boot it").press("Enter");
    await page.getByRole("button", { name: /^Boot m1-pro once/ }).press("Enter");
    await page.waitForURL(/\/jobs\/[^/]+$/);
    const job = new URL(page.url()).pathname.split("/").pop()!;
    await recorded("Boot it", "EXISTS(SELECT 1 FROM jobs WHERE id=? AND device='m1-pro')", job);
    await button("Cancel").press("Enter");
    await page.getByRole("button", { name: /^Cancel job / }).press("Enter");
    await recorded("Cancel job", "SELECT json_extract(data,'$.outcome')='canceled' FROM jobs WHERE id=?", job);
    await button("Retry").click();
    await recorded("Retry", "EXISTS(SELECT 1 FROM jobs WHERE json_extract(data,'$.retry_of')=?)", job);
    await button("Undo").click();
    await recorded("Undo Retry", "SELECT json_extract(data,'$.outcome')='canceled' FROM jobs WHERE json_extract(data,'$.retry_of')=?", job);
    await page.getByText(/is canceled\.$/).first().waitFor();
    await page.goto(at("/macs/m1-pro"));
    await button("End the Lease on m1-pro").first().press("Enter");
    await button("End my Lease").press("Enter");
    await recorded("End my Lease", free);
    await holder.waitFor({ state: "hidden", timeout: 5000 });
    expect(await fleet.evaluate(() => performance.timeOrigin)).toBe(documentStart);
    await fleet.close();
    await button("Take a Lease on m1-pro").first().waitFor();
    // A fresh Lease for the Admin to end from People.
    await button("Take a Lease on m1-pro").first().click();
    await button("Renew the Lease on m1-pro").first().waitFor();
    await recorded("M team took a fresh Lease for Admin to end", held);
  }
  if (viewer === 2) {
    await page.goto(at("/performance?set=bench-1"));
    const first = button("Rerun Performance on bench-pro");
    await hydrated(first);
    await first.press("Enter");
    const rerun = page.getByRole("button", { name: /^Run Performance again on bench-pro for Release 9\.9/ });
    await focused(rerun);
    expect(writes).toEqual([]);
    await rerun.press("Enter");
    await recorded("Performance rerun", rerunQueued);
    expect(writes).toEqual(["/api/perf/rerun"]);
    await recorded("9.9 has no verdict before Record not qualified", "NOT EXISTS(SELECT 1 FROM release_verdicts WHERE release='9.9')");
    await page.goto(at("/releases?open=9.9"));
    await page.getByLabel("Note (required)").fill("needs work");
    await twice(button("Record not qualified"));
    await recorded("Record not qualified", "EXISTS(SELECT 1 FROM release_verdicts WHERE release='9.9' AND state='not_qualified' AND note='needs work')");
    await button("Change to qualified").waitFor();
    const id = await labd.queueBuild();
    await page.goto(at("/builds/" + id));
    await twice(button("Cancel"));
    await recorded("Cancel build", "SELECT state='canceled' FROM builds WHERE id=?", id);
    await page.getByText(/canceled/i).first().waitFor();
  }
  if (viewer === 1) {
    await recorded("the expired spare token", "SELECT expires < ? FROM lab_tokens WHERE account_id=1 AND name='spare'", Date.now() * 1000);
    await page.goto(at("/me"));
    await button("Renew spare").click();
    await recorded("Renew spare", "SELECT expires > ? FROM lab_tokens WHERE account_id=1 AND name='spare'", Date.now() * 1000);
    await button("Renew spare").waitFor({ state: "detached" });
    await button("Revoke spare").waitFor();
    const signOut = page.locator("#macs").getByRole("button", { name: /^Sign out / });
    await twice(signOut);
    await recorded("Sign out sample Mac", "NOT EXISTS(SELECT 1 FROM published.mac_sign_ins WHERE account_id=1)");
    await page.locator("#macs tbody tr").waitFor({ state: "detached" });
    await page.locator('#tokens input[name="name"]').fill("desk");
    await button("Make a Lab token").press("Enter");
    await recorded("Make desk", "EXISTS(SELECT 1 FROM lab_tokens WHERE account_id=1 AND name='desk')");
    await button("I have copied it").click();
    await twice(button("Revoke desk"));
    await recorded("Revoke desk", "NOT EXISTS(SELECT 1 FROM lab_tokens WHERE account_id=1 AND name='desk')");
    await page.locator("#tokens tr").filter({ hasText: "desk" }).waitFor({ state: "detached" });
    await page.goto(at("/people?open=" + noRole.account));
    const person = page.locator("#person-" + noRole.account + "-open");
    const action = (name: string) => person.getByRole("button", { name, exact: true });
    for (const [start, next, mark] of [
      ["Mark as M team", "Make Maintainer", "m_team=1"],
      ["Make Maintainer", "Remove Maintainer", "maintainer=1"],
      ["Remove Maintainer", "Remove from M team", "maintainer=0 AND m_team=1"],
      ["Remove from M team", "Mark as M team", "m_team=0"],
      ["Block", "Unblock", "blocked_at IS NOT NULL"],
      ["Unblock", "Block", "blocked_at IS NULL"],
    ]) {
      await twice(action(start));
      await recorded(start, "SELECT " + mark + " FROM people WHERE account_id=?", noRole.account);
      await action(next).waitFor();
    }
    await administer(page, at, labd);
    await followAndReset(page, at, labd);
    await page.goto(at("/macs/study-pro"));
    const cable = page.getByRole("combobox", { name: "Cable", exact: true });
    await hydrated(cable);
    await cable.selectOption("middle");
    await button("Proving reset for study-pro").press("Enter");
    const prove = button("Send the Proving reset");
    await focused(prove);
    expect(writes).toEqual(["/api/perf/rerun"]);
    expect(labd.proofs()).toBe(0);
    await labd.beforeReset();
    const answer = page.waitForResponse(r => r.request().method() === "POST" && r.url() === page.url());
    await prove.press("Enter");
    await expect.poll(labd.proofs).toBe(1);
    expect((await labd.afterReset(answer)).ok()).toBe(true);
    expect(writes).toEqual(["/api/perf/rerun", "/api/devices/study-pro/reset?prove=middle"]);
    await recorded("Proving reset", proved);
  }
}

async function confirmFleet(page: Page, name: string, go: string) {
  await page.getByRole("button", { name, exact: true }).press("Enter");
  const group = page.getByRole("group", { name: "Confirm: " + name, exact: true });
  const question = group.getByRole("button", { name: go, exact: true });
  await expect.poll(() => question.evaluate(el => el === document.activeElement)).toBe(true);
  await Promise.all([
    page.waitForResponse(r => r.request().method() === "POST" && r.url() === page.url()),
    question.press("Enter"),
  ]);
}

async function administer(page: Page, at: Address, labd: Labd) {
  const recorded = records(labd);
  await page.locator("#mark-handle").fill("edith");
  await twice(page.getByRole("button", { name: "Give an Invite" }));
  await recorded("Give an Invite", "SELECT leave_to_lend=1 FROM people WHERE account_id=1010");
  await page.locator("#person-1010").getByText(/has leave to lend/).waitFor();

  await page.goto(at("/people?open=" + team.account));
  const holder = page.locator("#person-" + team.account + "-open");
  await twice(holder.getByRole("button", { name: "End Lease" }));
  await recorded("Admin ended the M team Lease", free);
  await holder.getByText("Holds no Lease.").waitFor();

  await page.goto(at("/macs/lent-mac"));
  await confirmFleet(page, "I am at the Mac · lent-mac", "Boot macOS");
  await recorded("I am at the Mac", "json_extract(macos_runs(),'$.runs.lent-mac.at_mac') IS NOT NULL");
  expect((await page.reload())?.status()).toBe(200);
  await page.getByRole("heading", { level: 1, name: "lent-mac" }).waitFor();
  expect(await page.getByRole("button", { name: "I am at the Mac · lent-mac" }).count()).toBe(0);
  await page.goto(at("/people?open=" + volunteer.account));
  const owner = page.locator("#person-" + volunteer.account + "-open");
  await twice(owner.getByRole("button", { name: "Sign out", exact: true }));
  await recorded("Sign out Volunteer Mac", "NOT EXISTS(SELECT 1 FROM published.mac_sign_ins WHERE account_id=?)", volunteer.account);
  await owner.getByText("No Mac signed in.").waitFor();
  const enrollment = owner.locator("li").filter({ hasText: "lent-mac" });
  await twice(enrollment.getByRole("button", { name: "End enrollment" }));
  await recorded("End enrollment", "EXISTS(SELECT 1 FROM retired_macs WHERE name='lent-mac')");
  // The row stays, as the line of an enrollment that ended.
  await owner.locator("li.text-caption").filter({ hasText: "lent-mac" }).waitFor();

  await page.goto(at("/macs/vol-air"));
  const marks = page.getByRole("region", { name: "Marks" });
  await marks.getByLabel("GitHub handle").fill("edith");
  await marks.getByRole("button", { name: "Mark vol-air's handle" }).click();
  await recorded("Mark handle", "EXISTS(SELECT 1 FROM published.mac_handles WHERE handle='edith' AND account_id=1010)");
  await marks.getByText("Mac handle changed.").waitFor();
  await marks.getByRole("button", { name: "Mark vol-air Counted" }).click();
  await recorded("Mark Counted", "SELECT json_extract(data,'$.counted') FROM devices WHERE name='vol-air'");
  await marks.getByRole("button", { name: "Take vol-air's Counted mark away" }).waitFor();
  const always = marks.getByRole("radio", { name: "Always" });
  expect(await marks.getByRole("radio", { name: "Closed" }).isChecked()).toBe(true);
  await always.check();
  await Promise.all([
    page.waitForResponse(r => r.request().method() === "POST" && r.url() === page.url()),
    marks.getByRole("button", { name: "Save" }).click(),
  ]);
  await page.reload();
  expect(await always.isChecked()).toBe(true);
  await recorded("Admin set Always", "SELECT json_extract(data,'$.window_wanted.rules[0]')='always' FROM devices WHERE name='vol-air'");
}

// The live Status checks still need vol-air. Only leave after those have run.
export async function finishLending(page: Page, at: Address, labd: Labd) {
  const recorded = records(labd);
  await recorded("Admin published j-test before the Volunteer deletes it", publishedJob);
  const card = await oneVisible(page.locator("#mac-vol-air"));
  expect(await card.locator('[data-part="reports"] a').first().getAttribute("href")).toMatch(/^\/results\/reports\//);
  await twice(card.getByRole("button", { name: /^Delete report / }));
  await recorded("Delete report", "NOT " + publishedJob);
  await card.getByText("The lab has published none from this Mac.").waitFor();
  await twice(card.getByRole("button", { name: "Leave", exact: true }));
  await recorded("Leave", "EXISTS(SELECT 1 FROM retired_macs WHERE name='vol-air')");
  await page.locator("#left-the-lab").getByText("vol-air", { exact: true }).waitFor();

  for (const approve of [false, true]) {
    await page.goto(at("/lend/confirm"));
    const session = await labd.lendCode();
    await page.locator('input[name="code"]').fill(session.code);
    await page.getByRole("button", { name: "Continue" }).press("Enter");
    const form = await oneVisible(page.locator("#confirm-lend"));
    await recorded("the code still awaits a decision", async () => await session.state() === "waiting");
    if (approve) {
      await form.locator('input[name="name"]').fill("study-air");
      await form.getByRole("checkbox").check();
      await form.getByRole("button", { name: "Accept terms and lend this Mac" }).press("Enter");
    } else await form.getByRole("button", { name: "Cancel" }).press("Enter");
    await page.locator("#lend-done").getByText(approve ? /Confirmed for study-air/ : /Cancelled/).waitFor();
    await recorded(approve ? "Confirm lending" : "Cancel lending", async () => await session.state() === (approve ? "approved" : "refused"));
  }
}

async function requestToLend(page: Page, labd: Labd) {
  const recorded = records(labd);
  await page.locator('select[name="model"]').selectOption({ index: 1 });
  await page.getByRole("button", { name: /^(Send a Request to lend|Ask again)$/ }).press("Enter");
  await recorded("Send a Request to lend", requestState, "waiting");
  await page.getByRole("button", { name: "Withdraw" }).waitFor();
}

// Keep the applicant and the Admin in separate sessions of the same browser.
export async function lendingDecisions(staff: Page, at: Address, applicant: () => Promise<Page>, labd: Labd) {
  const recorded = records(labd);
  const id = noRole.account;
  await recorded("Admin unblocked joshua before sign-in", "SELECT blocked_at IS NULL AND m_team=0 FROM people WHERE account_id=?", id);
  const person = staff.locator("#person-" + id + "-open");
  const action = (name: string) => person.getByRole("button", { name, exact: true });
  const guest = await applicant();
  for (const decision of ["Decline", "Approve"]) {
    await guest.goto(at("/lend"));
    await requestToLend(guest, labd);
    await staff.goto(at("/people"));
    const request = staff.locator("#request-" + id);
    await twice(request.getByRole("button", { name: decision }));
    await recorded(decision, requestState, decision === "Approve" ? "approved" : "declined");
    await request.waitFor({ state: "detached" });
  }
  await guest.goto(at("/me"));
  await guest.locator('#tokens input[name="name"]').fill("study");
  await guest.getByRole("button", { name: "Make a Lab token" }).click();
  await recorded("Make study", "EXISTS(SELECT 1 FROM lab_tokens WHERE account_id=? AND name='study')", id);
  await guest.getByRole("button", { name: "I have copied it" }).click();
  await staff.goto(at("/people?open=" + id));
  await person.getByLabel("Cap, in Macs").fill("6");
  await twice(action("Raise cap"));
  await recorded("Raise cap", "SELECT lend_cap=6 FROM people WHERE account_id=?", id);
  await person.getByText(/Cap: 0 of 6/).waitFor();
  await twice(action("Revoke"));
  await recorded("Revoke study", "NOT EXISTS(SELECT 1 FROM lab_tokens WHERE account_id=?)", id);
  await person.getByText("Has no Lab token.").waitFor();
  const cut = Date.now() * 1000;
  await twice(action("End all access"));
  await recorded("Admin ended all access", "SELECT sessions_from >= ? FROM people WHERE account_id=?", cut, id);
  await expect.poll(async () => {
    await guest.goto(at("/me"));
    return new URL(guest.url()).pathname;
  }).toBe("/sign-in");
  await guest.close();
  const returning = await applicant();
  await returning.goto(at("/me"));
  await twice(returning.getByRole("button", { name: "Ask to be forgotten" }));
  await recorded("Ask to be forgotten", "SELECT forget_asked IS NOT NULL FROM people WHERE account_id=?", id);
  await returning.getByText(/You asked to be forgotten on/).waitFor();
  await staff.goto(at("/people"));
  const forget = staff.locator("#forget-" + id);
  await twice(forget.getByRole("button", { name: "Forget" }));
  await recorded("Forget", "NOT EXISTS(SELECT 1 FROM people WHERE account_id=?)", id);
  await forget.waitFor({ state: "detached" });
  await returning.close();
}

export function seedWrites(data: string, ready: boolean) {
  const db = new DatabaseSync(join(data, ready ? "reports.db" : "labd.db"));
  const now = Date.now();
  try {
    if (ready) {
      const add = db.prepare("INSERT INTO mac_sign_ins(machine_id,account_id,handle,created_at,updated_at) VALUES(?,?,?,?,?)");
      for (const [id, handle] of [[1, "ada"], [volunteer.account, volunteer.handle]] as const)
        add.run("sample-" + id, id, handle, now * 1000, now * 1000);
      return;
    }
    db.prepare("INSERT INTO lab_tokens(hash,account_id,name,period,made,expires,told) VALUES('unused',1,'spare',30,?,?,1)")
      .run((now - 31 * 86400000) * 1000, (now - 86400000) * 1000);
    writeFileSync(join(data, "macos-runs.json"), JSON.stringify({
      owners: { "lent-mac": "d-lent" },
      runs: { "lent-mac": { id: "waiting", mac: "lent-mac", state: "queued", perf_run: 1, attended: true,
        told: new Date(now), expires: new Date(now + 86400000) } },
    }));
    const report = readFileSync(join(import.meta.dirname, "../../schema/golden/m2-max-image2.json"), "utf8");
    const document = JSON.parse(report);
    const kernel = document.machine.kernel;
    const dir = join(data, "jobs", "j-test");
    mkdirSync(dir, { recursive: true });
    const canonical = JSON.stringify(document, (_, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value);
    document.signature = simulatedMac(data).sign("omarchy-m-test-report", canonical);
    writeFileSync(join(dir, "report.json"), JSON.stringify(document));
    db.prepare("UPDATE devices SET data=json_set(data,'$.publish',json('true'),'$.known_good',?,'$.window_wanted',json(?)) WHERE name='vol-air'").run(kernel, JSON.stringify({ rules: ["always"], at: new Date(now) }));
    db.prepare("UPDATE jobs SET data=json_set(data,'$.result.omt',json(?)) WHERE id='j-test'")
      .run(JSON.stringify({ report: "report.json", kernel, known_good: true }));
  } finally {
    db.close();
  }
}
