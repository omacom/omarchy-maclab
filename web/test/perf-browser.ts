import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const noRole = { account: 3005, handle: "joshua" };
export const team = { account: 8102, handle: "petra" };
export const maintainer = { account: 3003, handle: "wendelin" };
export const volunteer = { account: 3004, handle: "vera" };

// Seed only the disposable lab. The device is read at startup, the
// published values after labd's startup reconciliation.
export function seedPerformance(data: string, ready: boolean, rerun = false) {
  const db = new DatabaseSync(join(data, ready ? "reports.db" : "labd.db"));
  const at = Date.now() * 1000;
  const mac = "a".repeat(32);
  const bench = "e".repeat(32);
  const artifact = "a package for the simulated Mac";
  const sha = createHash("sha256").update(artifact).digest("hex");
  const manifest = JSON.stringify({ release: "9.9", artifacts: [
    { name: "linux-aurora", version: "6.18.1-1", file: "linux-aurora.pkg.tar.zst", sha256: sha },
  ] });
  const digest = rerun ? createHash("sha256").update(manifest).digest("hex") : "1".repeat(64);
  const release = createHash("sha256").update("performance release\x00" + digest).digest("hex").slice(0, 32);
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
        .run("9.9",at,digest,"6.18.1-1","[]",rerun ? JSON.stringify([{mac:"bench-pro"}]) : "[]");
      if (rerun) {
        const dir = join(data, "frozen", "9.9");
        mkdirSync(join(dir, "expected"), { recursive: true });
        mkdirSync(join(data, "artifacts"), { recursive: true });
        writeFileSync(join(dir, "expected/manifest.json"), manifest);
        writeFileSync(join(dir, "PINS.expected"), digest + "  expected/manifest.json\n");
        writeFileSync(join(data, "artifacts", sha), artifact);
        const mac = { id: "bench-pro", name: "bench-pro", kind: "lab-owned", perf_key: bench,
          state: "ready", known_good: "stable", kernel: "stable", facts: { preflight_ok: true } };
        db.prepare("INSERT INTO devices(id, name, secret_hash, data) VALUES (?, ?, '', ?)").run(mac.id, mac.name, JSON.stringify(mac));
      }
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
    if (rerun) {
      db.prepare("INSERT INTO perf_macs(mac_key,kind,board,cpu_cores,gpu_cores,created_at) VALUES(?,?,?,?,?,?)")
        .run(bench,"lab_owned","j314s",10,16,at);
      value.run(bench,"bench-1","macos","","27.2.1","27C101","coremark-single",100,"iterations/s","",at);
      value.run(bench,"bench-1","omarchy",release,"","","coremark-single",90,"iterations/s","",at);
    }
  } finally {
    db.close();
  }
}
