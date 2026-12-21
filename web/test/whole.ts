import { fits } from "./phone";
import type axe from "axe-core";
import type { Locator, Page } from "playwright-core";
import { expect } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { noRole, team, volunteer } from "./perf-browser";
import { simulatedMac, type Labd } from "./labd";

type Address = (path: string) => string;

// Complete the subject suites with the public shell and the personal pages.
// The role-change test already walks the middle three signed-in roles.
export function personalPages(viewer: number) {
  const staff = viewer === 1 || viewer === 2;
  const paths: [string, number][] = [["/", 200], ["/status", 200], ["/terms", 200], ["/lend", 200]];
  for (const path of ["/me", "/lend/confirm", "/sign-in/mac/expired"]) paths.push([path, viewer ? 200 : 307]);
  paths.push(["/people", staff ? 200 : viewer ? 404 : 307]);
  if (!viewer) paths.push(["/sign-in", 200], ["/results/compares", 307]);
  return paths;
}

export async function checkShell(page: Page, at: Address, viewer: number) {
  const staff = viewer === 1 || viewer === 2;
  const team = staff || viewer === 3;
  for (const [path, status] of personalPages(viewer)) {
    if (status === 307 || (path === "/lend" && viewer === 0)) continue;
    if (viewer !== 1 && viewer !== 4 && !["/", "/terms", "/status", "/sign-in"].includes(path)) continue;
    const response = await page.goto(at(path));
    expect(response?.status(), path).toBe(status);
    await page.locator('main:visible:not([aria-busy=true]) h1:visible').first().waitFor();
    const issues = await page.evaluate(async () =>
      (await (window as unknown as { axe: typeof axe }).axe.run(document)).violations.map(v => [v.id, v.nodes[0].target]));
    expect.soft(issues, path).toEqual([]);
    await fits(page, path);
    if (path !== "/status") continue;
    await page.keyboard.press("Meta+k");
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("searchbox").waitFor();
    await dialog.getByText("Looking up records…").waitFor({ state: "hidden" });
    const paths = await dialog.locator("a").evaluateAll(links => links.map(link => link.getAttribute("href")));
    const allowed = ["/", "/status", "/terms", "/lend", "/performance", "/candidates", "/results",
      ...["models","features","gaps","aurora","reports","data"].map(key => "/results/" + key),
      ...(viewer ? ["/me", "/lend/confirm"] : ["/sign-in"]),
      ...(team ? ["/jobs", "/fleet", "/releases", "/boot"] : []),
      ...(staff ? ["/builds", "/builds/sets", "/people", "/results/compares"] : [])];
    expect(paths.filter(path => path && !/^\/(jobs|macs|builds)\/(?!sets$)|^\/people\?/.test(path) && path !== "/my-macs").sort()).toEqual(allowed.sort());
    expect(paths.includes("/macs/m1-pro")).toBe(team);
    expect(paths.includes("/jobs/j-test")).toBe(team || viewer === 4);
    expect(paths.some(path => path?.startsWith("/people?"))).toBe(staff);
    await page.keyboard.press("Escape");
  }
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
  await page.goto(at("/jobs"));
  await page.getByRole("link", { name: "j-test", exact: true }).press("Enter");
  await page.waitForURL(at("/jobs/j-test"));
  await page.getByLabel("Log lines").waitFor();
  await fits(page, "follow job");
  await confirmFleet(page, "Publish report for job j-test", "Publish report");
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
  await page.keyboard.press("Meta+k");
  await page.getByRole("searchbox").fill("Hard reset m1-pro");
  await page.keyboard.press("Enter");
  await focused(confirm.getByRole("button", { name: "Hard reset m1-pro" }));
  expect(labd.resets()).toBe(0);
  await page.keyboard.press("Enter");
  await expect.poll(labd.resets).toBe(1);
}

// The second question must receive the keyboard before the write.
async function twice(first: Locator) {
  await first.press("Enter");
  await first.page().getByRole("button", { name: "Leave it as it is", exact: true }).waitFor({ timeout: 5000 });
  const question = first.page().locator('button[data-variant="destructive"]:focus');
  await question.waitFor({ timeout: 5000 });
  await question.press("Enter");
}

export async function personalWrites(page: Page, at: Address, viewer: number, labd: Labd) {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  if (viewer === 5) {
    await page.goto(at("/lend"));
    await requestToLend(page);
    await twice(button("Withdraw"));
    await button("Send a Request to lend").waitFor();
    await page.goto(at("/me"));
    await twice(button("End all access"));
    await page.locator("header").getByRole("link", { name: "Sign in", exact: true }).waitFor();
  }
  if (viewer === 4) {
    await page.goto(at("/my-macs"));
    await button("Accept").click();
    await button("Accept").waitFor({ state: "hidden" });
    const card = page.getByRole("region", { name: "What you do to vol-air" });
    const act = (name: string) => card.getByRole("button", { name, exact: true });
    for (const [start, end] of [["Pause", "Resume"], ["Limit to Qualification", "Remove limit"]]) {
      await twice(act(start));
      await act(end).press("Enter");
      await act(start).waitFor();
    }
    const availability = page.getByRole("region", { name: "Availability window of vol-air" });
    const closed = availability.getByRole("radio", { name: "Closed" });
    await closed.check();
    await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" && response.url() === page.url()),
      availability.getByRole("button", { name: "Save" }).click(),
    ]);
    await page.reload();
    expect(await closed.isChecked()).toBe(true);
    const setup = page.getByRole("region", { name: "macOS set-up of vol-air" });
    await setup.getByRole("button", { name: "Set up macOS" }).click();
    await setup.getByRole("button", { name: "I have copied it" }).click();
  }
  if (viewer === 3) {
    await page.goto(at("/macs/m1-pro"));
    await button("Take a Lease on m1-pro").first().click();
    await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" && response.url() === page.url()),
      button("Renew the Lease on m1-pro").first().click(),
    ]);
    await page.goto(at("/boot?mac=m1-pro"));
    await page.locator('input[name="kernel"][value="current"]').check();
    await button("Boot it").press("Enter");
    await page.getByRole("button", { name: /^Boot m1-pro once/ }).press("Enter");
    await page.waitForURL(/\/jobs\/[^/]+$/);
    await button("Cancel").press("Enter");
    await page.getByRole("button", { name: /^Cancel job / }).press("Enter");
    await button("Retry").click();
    await button("Undo").click();
    await page.getByText(/is canceled\.$/).first().waitFor();
    await page.goto(at("/macs/m1-pro"));
    await button("End the Lease on m1-pro").first().press("Enter");
    await button("End my Lease").press("Enter");
    await button("Take a Lease on m1-pro").first().waitFor();
    // A fresh Lease for the Admin to end from People.
    await button("Take a Lease on m1-pro").first().click();
    await button("Renew the Lease on m1-pro").first().waitFor();
  }
  if (viewer === 2) {
    await page.goto(at("/releases?open=9.9"));
    await page.getByLabel("Note (required)").fill("needs work");
    await twice(button("Record not qualified"));
    await button("Change to qualified").waitFor();
    const id = await labd.queueBuild();
    await page.goto(at("/builds/" + id));
    await twice(button("Cancel"));
    await page.getByText(/canceled/i).first().waitFor();
  }
  if (viewer === 1) {
    await page.goto(at("/me"));
    await button("Renew spare").click();
    await button("Renew spare").waitFor({ state: "detached" });
    await button("Revoke spare").waitFor();
    const signOut = page.locator("#macs").getByRole("button", { name: /^Sign out / });
    await twice(signOut);
    await page.locator("#macs tbody tr").waitFor({ state: "detached" });
    await page.locator('#tokens input[name="name"]').fill("desk");
    await button("Make a Lab token").press("Enter");
    await button("I have copied it").click();
    await twice(button("Revoke desk"));
    await page.locator("#tokens tr").filter({ hasText: "desk" }).waitFor({ state: "detached" });
    await page.goto(at("/people?open=" + noRole.account));
    const person = page.locator("#person-" + noRole.account + "-open");
    const action = (name: string) => person.getByRole("button", { name, exact: true });
    for (const [start, next] of [
      ["Mark as M team", "Make Maintainer"],
      ["Make Maintainer", "Remove Maintainer"],
      ["Remove Maintainer", "Remove from M team"],
      ["Remove from M team", "Mark as M team"],
      ["Block", "Unblock"],
      ["Unblock", "Block"],
    ]) {
      await twice(action(start));
      await action(next).waitFor();
    }
    await administer(page, at);
    await followAndReset(page, at, labd);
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

async function administer(page: Page, at: Address) {
  await page.locator("#mark-handle").fill("edith");
  await twice(page.getByRole("button", { name: "Give an Invite" }));
  await page.locator("#person-1010").getByText(/has leave to lend/).waitFor();

  await page.goto(at("/people?open=" + team.account));
  const holder = page.locator("#person-" + team.account + "-open");
  await twice(holder.getByRole("button", { name: "End Lease" }));
  await holder.getByText("Holds no Lease.").waitFor();

  await page.goto(at("/macs/lent-mac"));
  await confirmFleet(page, "I am at the Mac · lent-mac", "Boot macOS");
  expect((await page.reload())?.status()).toBe(200);
  await page.getByRole("heading", { level: 1, name: "lent-mac" }).waitFor();
  expect(await page.getByRole("button", { name: "I am at the Mac · lent-mac" }).count()).toBe(0);
  await page.goto(at("/people?open=" + volunteer.account));
  const owner = page.locator("#person-" + volunteer.account + "-open");
  await twice(owner.getByRole("button", { name: "Sign out", exact: true }));
  await owner.getByText("No Mac signed in.").waitFor();
  const enrollment = owner.locator("li").filter({ hasText: "lent-mac" });
  await twice(enrollment.getByRole("button", { name: "End enrollment" }));
  // The row stays, as the line of an enrollment that ended.
  await owner.locator("li.text-caption").filter({ hasText: "lent-mac" }).waitFor();

  await page.goto(at("/macs/vol-air"));
  const marks = page.getByRole("region", { name: "Marks" });
  await marks.getByLabel("GitHub handle").fill("edith");
  await marks.getByRole("button", { name: "Mark vol-air's handle" }).click();
  await marks.getByText("Mac handle changed.").waitFor();
  await marks.getByRole("button", { name: "Mark vol-air Counted" }).click();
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
}

// The live Status checks still need vol-air. Only leave after those have run.
export async function finishLending(page: Page, at: Address, labd: Labd) {
  const card = page.locator("#mac-vol-air");
  await twice(card.getByRole("button", { name: /^Delete report / }));
  await card.getByText("The lab has published none from this Mac.").waitFor();
  await twice(card.getByRole("button", { name: "Leave", exact: true }));
  await page.locator("#left-the-lab").getByText("vol-air", { exact: true }).waitFor();

  for (const approve of [false, true]) {
    await page.goto(at("/lend/confirm"));
    await page.locator('input[name="code"]').fill(await labd.lendCode());
    await page.getByRole("button", { name: "Continue" }).press("Enter");
    const form = page.locator("#confirm-lend");
    if (approve) {
      await form.locator('input[name="name"]').fill("study-air");
      await form.getByRole("checkbox").check();
      await form.getByRole("button", { name: "Accept terms and lend this Mac" }).press("Enter");
    } else await form.getByRole("button", { name: "Cancel" }).press("Enter");
    await page.locator("#lend-done").getByText(approve ? /Confirmed for study-air/ : /Cancelled/).waitFor();
  }
}

async function requestToLend(page: Page) {
  await page.locator('select[name="model"]').selectOption({ index: 1 });
  await page.getByRole("button", { name: /^(Send a Request to lend|Ask again)$/ }).press("Enter");
  await page.getByRole("button", { name: "Withdraw" }).waitFor();
}

// Keep the applicant and the Admin in separate sessions of the same browser.
export async function lendingDecisions(staff: Page, at: Address, applicant: () => Promise<Page>) {
  const id = noRole.account;
  const person = staff.locator("#person-" + id + "-open");
  const action = (name: string) => person.getByRole("button", { name, exact: true });
  const guest = await applicant();
  for (const decision of ["Decline", "Approve"]) {
    await guest.goto(at("/lend"));
    await requestToLend(guest);
    await staff.goto(at("/people"));
    const request = staff.locator("#request-" + id);
    await twice(request.getByRole("button", { name: decision }));
    await request.waitFor({ state: "detached" });
  }
  await guest.goto(at("/me"));
  await guest.locator('#tokens input[name="name"]').fill("study");
  await guest.getByRole("button", { name: "Make a Lab token" }).click();
  await guest.getByRole("button", { name: "I have copied it" }).click();
  await staff.goto(at("/people?open=" + id));
  await person.getByLabel("Cap, in Macs").fill("6");
  await twice(action("Raise cap"));
  await person.getByText(/Cap: 0 of 6/).waitFor();
  await twice(action("Revoke"));
  await person.getByText("Has no Lab token.").waitFor();
  await twice(action("End all access"));
  await expect.poll(async () => {
    await guest.goto(at("/me"));
    return new URL(guest.url()).pathname;
  }).toBe("/sign-in");
  await guest.close();
  const returning = await applicant();
  await returning.goto(at("/me"));
  await twice(returning.getByRole("button", { name: "Ask to be forgotten" }));
  await returning.getByText(/You asked to be forgotten on/).waitFor();
  await staff.goto(at("/people"));
  const forget = staff.locator("#forget-" + id);
  await twice(forget.getByRole("button", { name: "Forget" }));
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
    db.prepare("UPDATE devices SET data=json_set(data,'$.publish',json('true'),'$.known_good',?) WHERE name='vol-air'").run(kernel);
    db.prepare("UPDATE jobs SET data=json_set(data,'$.result.omt',json(?)) WHERE id='j-test'")
      .run(JSON.stringify({ report: "report.json", kernel, known_good: true }));
  } finally {
    db.close();
  }
}
