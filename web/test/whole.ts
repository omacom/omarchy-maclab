import { fits } from "./phone";
import type axe from "axe-core";
import type { Locator, Page } from "playwright-core";
import { expect } from "vitest";
import { noRole } from "./perf-browser";
import type { Labd } from "./labd";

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
  await first.waitFor({ state: "hidden" });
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
    await followAndReset(page, at, labd);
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
