// @vitest-environment jsdom
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import Boot from "@/app/(lab)/boot/page";
import Builds from "@/app/(lab)/builds/page";
import Build from "@/app/(lab)/builds/[id]/page";
import Sets from "@/app/(lab)/builds/sets/page";
import SetPage from "@/app/(lab)/builds/sets/[name]/page";
import Releases from "@/app/(lab)/releases/page";
import { callLabd } from "@/lib/labd/client";
import type { Schemas } from "@/lib/labd/contract";
import { forgetKey, mintPass, passHeader, type PassHolder } from "@/lib/labd/pass";
import { signIn } from "@/lib/labd/sessions";
import { ask, startLabd, type Labd } from "../labd";
import { people, seed } from "../fleet-seed";
import { render } from "./render";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
let labd: Labd;
let viewer: PassHolder & { signedIn: true };
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", async () => (await import("./mocks")).navigation);
vi.mock("next/link", async () => ({ default: (await import("./mocks")).Link }));
vi.mock("@/lib/labd/viewer", async original => ({
  ...(await original<typeof import("@/lib/labd/viewer")>()),
  currentViewer: async () => viewer,
}));

function populate(dir: string, ready: boolean) {
  seed(dir, ready);
  const db = new DatabaseSync(join(dir, ready ? "reports.db" : "labd.db"));
  const run = JSON.parse(readFileSync(join(import.meta.dirname, "../../../schema/golden/m2-max-image2.json"), "utf8"));
  run.system.candidate_set = "edge-1";
  const records = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/builds", name + ".json"), "utf8"));
  const at = Date.now() * 1000;
  try {
    if (ready) {
      // Add open builds after startup so reconciliation does not end them.
      db.prepare("ATTACH DATABASE ? AS lab").run(join(dir, "labd.db"));
      for (const b of records("builds")) {
        db.prepare("INSERT INTO lab.builds(id,key,created,state,data) VALUES(?,?,?,?,?)")
          .run(b.id, b.key, Date.parse(b.created) * 1000, b.state, JSON.stringify(b));
        const path = join(dir, "builds", b.id);
        mkdirSync(path, { recursive: true });
        writeFileSync(join(path, "build.log"), b.id + " started\n" + b.state + "\n");
      }
      db.prepare(`INSERT INTO reports(public_id,deletion_token_digest,schema_version,body,created_at,updated_at,verified,machine_id)
        VALUES('run000000000000000000001','',?,?,?,?,1,'sample')`).run(run.schema_version, JSON.stringify(run), at, at);
      return;
    }
    for (const set of records("sets"))
      db.prepare("INSERT INTO package_sets(name,created,data) VALUES(?,?,?)")
        .run(set.name, Date.parse(set.created) * 1000, JSON.stringify(set));

    const digest = "1".repeat(64);
    const macs = [{ mac: "m1-pro", configuration: "j314s" }, { mac: "vol-air", configuration: "j313" }];
    db.prepare(`INSERT INTO releases(name,frozen_at,frozen_by_id,frozen_by,manifest_sha256,kernel,packages,macs)
      VALUES('9.9',?,1,'ada',?,'6.18.1-1',?,?), ('9.8',1,0,'',?,'','[]','[]')`)
      .run(at, digest, JSON.stringify(run.system.packages), JSON.stringify(macs), "2".repeat(64));
    db.prepare("INSERT INTO release_approvals(release,position,account_id) VALUES('9.9',0,2)").run();
    db.prepare(`INSERT INTO release_verdicts(release,at,state,note,account_id,handle)
      VALUES('9.9',1,'qualified','passed',3,'grace'),('9.9',2,'revoked','check again',2,'ravi')`).run();
    db.prepare(`INSERT INTO release_promotions(release,at,mac,device_id,job,kernel,account_id,handle)
      VALUES('9.9',1,'m1-pro','m1-pro','j-other','stable',1,'ada')`).run();
    db.prepare(`UPDATE jobs SET data=json_set(data,'$.spec.installed_manifest',?,
      '$.outcome',CASE WHEN device='vol-air' THEN 'tests_failed' ELSE 'pass' END)`).run(digest);
  } finally {
    db.close();
  }
}

beforeAll(async () => {
  labd = await startLabd(populate);
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
  vi.stubEnv("LAB_WEB_PASS_KEY", labd.keyFile);
  forgetKey();
}, 120_000);
afterAll(async () => {
  await labd?.stop();
  forgetKey();
  vi.unstubAllEnvs();
});

async function as(account: number) {
  const answer = await signIn(account, people[account], async () => ({
    signedIn: true as const, account, session: "test-" + account, sessionBegan: new Date(),
  }));
  if (!answer.ok) throw Error("sign-in failed");
  viewer = answer.session;
}

async function read(path: string) {
  const answer = await ask(labd.socket, path, { [passHeader]: await mintPass(viewer, "GET", path) });
  expect(answer.status, path).toBe(200);
  return answer.body;
}

async function compare(path: string, page: (props: never) => Promise<React.ReactNode>, params = {}) {
  const searchParams = Object.fromEntries(new URLSearchParams(path.split("?")[1]));
  const root = await render(await page({ params: Promise.resolve(params), searchParams: Promise.resolve(searchParams) } as never));
  return root;
}

test.each([1, 2])("Builds show labd's source, attribution, times, files and log for viewer %i", async account => {
  await as(account);
  const root = await compare("/builds", Builds);
  const builds: Schemas["Build"][] = JSON.parse(await read("/api/builds"));
  expect(builds).toHaveLength(6);
  for (const { id, state, error } of builds) {
    expect(root.querySelector(`a[href="/builds/${id}"]`)).toBeTruthy();
    const detail = await compare("/builds/" + id, Build, { id });
    expect(detail.querySelector("h1")?.textContent).toContain(id);
    expect(detail.textContent).toContain(state);
    if (error) expect(detail.textContent).toContain(error);
    expect(detail.querySelector("pre")?.textContent).toContain(id);
  }
});

test.each([1, 2])("Package sets retain sources and checksums for viewer %i", async account => {
  await as(account);
  const root = await compare("/builds/sets", Sets);

  const sets: Schemas["PackageSet"][] = JSON.parse(await read("/api/sets"));
  expect(sets.length).toBeGreaterThan(1);
  for (const { name, items } of sets) {
    expect(root.querySelector(`a[href="/builds/sets/${name}"]`)).toBeTruthy();
    const rootSet = await compare("/builds/sets/" + name, SetPage, { name });
    expect(rootSet.querySelector("h1")?.textContent).toBe(name);

    expect(rootSet.textContent).toContain("Packages (" + items!.length + ")");

  }
});

test("Releases keep the manifest, Installed runs, Promotion, warnings and verdict history", async () => {
  for (const account of [1, 2, 3]) {
    await as(account);
    for (const open of ["9.9", "9.8"]) {
      const root = await compare("/releases?open=" + open, Releases);
      const data: Schemas["ReleasesData"] = JSON.parse(await read("/api/releases?open=" + open));
      const detail = data.Rows!.find(r => r.Name === open)!;
      expect(detail.Open).toBeTruthy();
      if (open === "9.9") {
        expect(detail.Sets?.length).toBe(1);
        expect(detail.Open!.Warnings?.length).toBe(1);
        expect(detail.Open!.ApprovedBy?.length).toBe(1);
        expect(detail.Open!.History?.length).toBe(2);
        expect(detail.Open!.Macs?.some(m => m.Run && m.Promoted)).toBe(true);
      }

      const shown = root.querySelector(`[id="release-${open}"] + tr`)!;
      for (const entry of detail.Open!.History ?? []) expect(shown.textContent).toContain(entry.Note);
    }
  }
});

test("Boot retains each viewer's choices, defaults, descriptions and commands", async () => {
  for (const account of [1, 2, 3]) {
    await as(account);
    const params = { name: "m1-pro" };
    if (account !== 1) {
      const lease = await callLabd(viewer, "POST /api/devices/{name}/lease", {
        params, body: { holder: people[account], ttl_sec: 3600 },
      });
      expect(lease.ok).toBe(true);
    }
    const root = await compare("/boot?mac=m1-pro", Boot);
    const data: Schemas["BootData"] = JSON.parse(await read("/api/boot?mac=m1-pro"));
    expect(data.Macs?.some(m => m.Chosen)).toBe(true);
    for (const mac of data.Macs ?? []) expect(root.textContent).toContain(mac.Name);
    expect(root.querySelector("form button")).toBeTruthy();
    if (account !== 1) expect((await callLabd(viewer, "DELETE /api/devices/{name}/lease", { params })).ok).toBe(true);
  }
});
