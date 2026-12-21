import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fits, phone } from "./phone";
import axe from "axe-core";
import type { Page } from "playwright-core";
import { expect } from "vitest";

export const noRole = { account: 3005, handle: "joshua" };
export const team = { account: 8102, handle: "petra" };
export const maintainer = { account: 3003, handle: "wendelin" };
export const volunteer = { account: 3004, handle: "vera" };

// Seed only the disposable lab. The device is read at startup, the
// published values after labd's startup reconciliation.
export function seedPerformance(data: string, ready: boolean) {
  const db = new DatabaseSync(join(data, ready ? "reports.db" : "labd.db"));
  const at = Date.now() * 1000;
  const mac = "a".repeat(32);
  const release = createHash("sha256").update("performance release\x00" + "1".repeat(64)).digest("hex").slice(0, 32);
  try {
    if (!ready) {
      const add = db.prepare("INSERT INTO people(account_id,handle,added,m_team,maintainer) VALUES(?,?,?,?,?)");
      add.run(team.account, team.handle, at, 1, 0);
      add.run(maintainer.account, maintainer.handle, at, 1, 1);
      add.run(volunteer.account, volunteer.handle, at, 0, 0);
      const device = { id: "d-lent", name: "lent-mac", kind: "volunteer", volunteer: true, volunteer_id: volunteer.account,
        state: "offline", perf_key: mac, publish: true };
      db.prepare("INSERT INTO devices(id,name,secret_hash,data) VALUES(?,?,?,?)").run(device.id,device.name,"",JSON.stringify(device));
      const build = JSON.parse(readFileSync(join(import.meta.dirname,"fixtures/builds/builds.json"),"utf8"))[2];
      db.prepare("INSERT INTO builds(id,key,created,state,data) VALUES(?,?,?,?,?)").run(build.id,build.key,at,build.state,JSON.stringify(build));
      const set = JSON.parse(readFileSync(join(import.meta.dirname,"fixtures/builds/sets.json"),"utf8"))[0];
      db.prepare("INSERT INTO package_sets(name,created,data) VALUES(?,?,?)").run(set.name,at,JSON.stringify(set));
      db.prepare("INSERT INTO releases(name,frozen_at,manifest_sha256,kernel,packages,macs) VALUES(?,?,?,?,?,?)")
        .run("9.9",at,"1".repeat(64),"6.18.1-1","[]","[]");
      return;
    }
    const report = JSON.parse(readFileSync(join(import.meta.dirname,"../../schema/golden/m2-max-image2.json"),"utf8"));
    report.system.candidate_set = "edge-1";
    db.prepare("INSERT INTO reports(public_id,deletion_token_digest,schema_version,body,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("r1","",report.schema_version,JSON.stringify(report),at,at);
    db.prepare("INSERT INTO perf_macs(mac_key,kind,board,cpu_cores,gpu_cores,created_at) VALUES(?,?,?,?,?,?)")
      .run(mac,"volunteer","j314s",10,16,at);
    db.prepare("INSERT INTO perf_releases(release_key,kernel,verdict,position,created_at) VALUES(?,?,?,?,?)")
      .run(release,"6.18.1-1","qualified",1,at);
    const value = db.prepare("INSERT INTO perf_values(mac_key,set_name,side,release_key,macos_version,macos_build,metric,value,unit,api,measured_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
    value.run(mac,"bench-1","macos","","27.2.1","27C101","coremark-single",100,"iterations/s","",at);
    value.run(mac,"bench-1","omarchy",release,"","","coremark-single",90,"iterations/s","",at);
  } finally {
    db.close();
  }
}

export async function checkPerformance(page: Page, at: (path: string) => string, role: string) {
  if (role === "Admin") await page.setViewportSize(phone);
  const team = ["M team member","Maintainer","Admin"].includes(role);
  const builds = ["Maintainer","Admin"].includes(role);
  const routes = [
    ["/performance?set=bench-1",true], ["/performance/j314s/10c-16g?set=bench-1",true],
    ["/candidates",true], ["/candidates/edge-1",true],
    ["/builds",builds], ["/builds/b1219-221030-9d8e",builds],
    ["/builds/sets",builds], ["/builds/sets/aurora-7.2-rc3",builds],
    ["/boot",team], ["/releases?open=9.9",team],
  ] as const;
  for (const [path, visible] of routes) {
    const response = await page.goto(at(path));
    const where = role + " " + path;
    if (!visible && role === "Signed out") {
      await page.waitForURL(/\/sign-in\?/);
      continue;
    }
    expect(response?.status(), where).toBe(visible ? 200 : 404);
    if (!visible) continue;
    const main = page.locator('main:visible:not([aria-busy="true"]):not(:has([aria-busy="true"]))');
    await main.getByRole("heading", { level: 1 }).waitFor({ state: "visible", timeout: 5000 });
    expect(await page.locator("main h1:visible").count(), where).toBe(1);
    expect(await page.getByRole("main").getByRole("heading", { level: 1 }).count(), where).toBe(1);
    const text = await main.innerText();
    expect(text,where).not.toContain("labd is not answering");
    if (path.startsWith("/performance?")) {
      expect(text,where).toContain("90");
      expect(text.includes("Each Mac against macOS"),where).toBe(team);
      expect(text.includes("Rerun Performance on lent-mac"), where).toBe(builds);
      if (!team) expect(await page.content(),where).not.toContain("lent-mac");
    }
    if (path.startsWith("/releases")) expect(text,where).toContain("Record qualified");
    await page.evaluate(axe.source);
    const issues = await main.evaluate(async (element) => (await (window as typeof window & { axe: typeof axe }).axe.run(element)).violations.map(v => [v.id,v.nodes[0].target]));
    expect(issues, where).toEqual([]);
    if (role === "Admin") await fits(page, where);
  }
  for (const path of ["/performance/missing/1c-1g", "/candidates/missing", ...(builds ? ["/builds/missing","/builds/sets/missing"] : [])]) {
    expect((await page.goto(at(path)))?.status(),path).toBe(404);
  }
}
