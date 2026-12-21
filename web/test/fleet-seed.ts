import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
export const people = ["", "ada", "ravi", "grace", "linus", "bob"];
export function seed(data: string, ready: boolean, lender?: number) {
  if (ready) return;
  const screens = join(data, "screens", "vol-air");
  mkdirSync(screens, { recursive: true });
  writeFileSync(join(screens, "123.jpg"), "kept");
  const file = join(data, "labd.db");
  const db = new DatabaseSync(file);
  try {
    if (lender) {
      db.prepare("UPDATE people SET leave_to_lend=1 WHERE account_id=?").run(lender);
    } else for (let i = 2; i < people.length; i++)
      db.prepare("INSERT INTO people(account_id,handle,added,maintainer,m_team,leave_to_lend) VALUES(?,?,1,?,?,?)").run(
        i,
        people[i],
        +(i === 2),
        +(i === 3),
        +(i === 4),
      );
    const now = new Date().toISOString();
    for (const name of ["m1-pro", "vol-air"]) {
      const own = name === "vol-air";
      const mac = {
        name,
        id: name,
        kind: own ? "volunteer" : "lab-owned",
        volunteer_id: own ? (lender ?? 4) : 0,
        state: "ready",
        facts: { preflight_ok: true, agent_version: own ? "0.1.0" : "" },
        known_good: "stable",
        kernel: "stable",
        last_seen: now,
      };
      db.prepare("INSERT INTO devices(id,name,secret_hash,data) VALUES(?,?,?,?)").run(name, name, name, JSON.stringify(mac));
    }
    const job = {
      id: "j-test",
      device_id: "vol-air",
      spec: { device: "vol-air" },
      created: now,
      updated: now,
      state: "done",
      outcome: "pass",
      events: [{ time: now, msg: "<script>bad()</script>" }],
      result: { booted: true, boot_seconds: 7 },
    };
    db.prepare("INSERT INTO jobs(id,device,created,state,data) VALUES(?,?,1,'done',?)").run(job.id, "vol-air", JSON.stringify(job));
    const other = {
      ...job,
      id: "j-other",
      device_id: "m1-pro",
      spec: { device: "m1-pro", compare: { before: "current", after: "next", tier: "default" } },
      result: { compare: { before: "current", after: "next", tier: "default", sides: [], fixed: 0, regressed: 0 } },
    };
    db.prepare("INSERT INTO jobs(id,device,created,state,data) VALUES(?,?,2,'done',?)").run(other.id, "m1-pro", JSON.stringify(other));
  } finally {
    db.close();
  }
}
