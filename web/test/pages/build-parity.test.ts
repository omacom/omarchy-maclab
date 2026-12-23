// @vitest-environment jsdom
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { whenDay, took } from "@/components/builds/words";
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

function cells(row: Element) {
  return [...row.querySelectorAll("td")].map(cell => cell.textContent);
}

test.each([1, 2])("Builds show labd's source, attribution, times, files and log for viewer %i", async account => {
  await as(account);
  const root = await compare("/builds", Builds);
  const builds: Schemas["Build"][] = JSON.parse(await read("/api/builds"));
  expect(builds).toHaveLength(6);
  for (const b of builds) {
    const { id, state, error, source } = b;
    const from = source.repo ? source.repo.replace("https://github.com/", "") +
      (source.ref ? "@" + source.ref : "") + (source.sha ? " " + source.sha.slice(0, 12) : "") : "";
    const asked = b.asked_by === "labd" ? "the lab" : b.asked_by ? "@" + b.asked_by + (b.by_team ? "M team" : "") : "not recorded";
    const what = b.kind === "package" ? "packages from " + b.recipe_dir + ", pkgrel " + b.pkgrel : b.release || "a kernel";
    const doing = state === "running" ? b.stage + " " + Math.round(b.progress! * 100) + "%" : "";
    expect(cells(root.querySelector("#build-" + id)!)).toEqual([
      id, what + from, b.device || b.config_name || "–", asked, state + doing, whenDay(b.created), b.seconds ? took(b.seconds) : "–",
    ]);
    expect(root.querySelector(`a[href="/builds/${id}"]`)).toBeTruthy();
    const detail = await compare("/builds/" + id, Build, { id });
    expect(detail.querySelector("h1")?.textContent).toContain(id);
    expect(detail.textContent).toContain(state);
    if (error) expect(detail.textContent).toContain(error);
    expect(detail.querySelector("pre")?.textContent.trim()).toBe(id + " started\n" + state);
    const facts = Object.fromEntries([...detail.querySelectorAll("dt")].map(dt => [dt.textContent, dt.nextElementSibling!.textContent]));
    expect(facts).toMatchObject({ Build: id, "Asked by": asked, Asked: whenDay(b.created) });
    if (from) expect(facts.Source).toBe(from);
    if (b.started && !b.started.startsWith("0001-"))
      expect(facts.Started).toBe(whenDay(b.started) + (b.builder ? ", on " + b.builder : ""));
    if (b.seconds) expect(facts.Took).toBe(took(b.seconds));
    if (b.config_sha) expect(facts.Config).toContain(b.config_sha.slice(0, 8));
    if (b.artifact) expect(facts.Artifact).toContain(b.artifact);
    expect([...detail.querySelectorAll("tbody tr")].map(row => [...cells(row), row.querySelector("a")?.getAttribute("href")]))
      .toEqual((b.files ?? []).map(f => [f.name, Math.floor(f.size / 2 ** 20) + " MB", f.sha256,
        "/relay/api/builds/" + id + "/files/" + encodeURIComponent(f.name)]));
  }
});

test.each([1, 2])("Package sets retain sources and checksums for viewer %i", async account => {
  await as(account);
  const root = await compare("/builds/sets", Sets);

  const sets: Schemas["PackageSet"][] = JSON.parse(await read("/api/sets"));
  expect(sets.length).toBeGreaterThan(1);
  expect([...root.querySelectorAll("tbody tr")].map(cells)).toEqual(sets.map(s =>
    [s.name, String(s.items!.length), s.captured_from || "–", s.created_by ? "@" + s.created_by : "–", whenDay(s.created)]));
  for (const { name, items } of sets) {
    expect(root.querySelector(`a[href="/builds/sets/${name}"]`)).toBeTruthy();
    const rootSet = await compare("/builds/sets/" + name, SetPage, { name });
    expect(rootSet.querySelector("h1")?.textContent).toBe(name);

    expect(rootSet.textContent).toContain("Packages (" + items!.length + ")");
    expect([...rootSet.querySelectorAll("tbody tr")].map(row => [...cells(row), row.querySelector("a")?.getAttribute("href")]))
      .toEqual(items!.map(i => [
        i.package, i.source + (i.source === "build" ? " " + i.ref : "") + (i.file ?? ""),
        i.version || "–", i.sha256 || "from the repositories",
        i.source === "build" ? "/builds/" + encodeURIComponent(i.ref) : undefined,
      ]));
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
      const o = detail.Open!;
      expect([...root.querySelectorAll("tr[id^=release-]:has(a[aria-expanded])")].map(row => row.id)).toEqual(data.Rows!.map(r => "release-" + r.Name));
      for (const r of data.Rows!) {
        const row = root.querySelector(`[id="release-${r.Name}"]`)!;
        expect(cells(row)).toEqual([
          (r.Open ? "▾ " : "▸ ") + r.Name, (r.FrozenBy ? "@" + r.FrozenBy : "not known") + r.FrozenAt,
          r.State.Words + r.StateDay, r.Coverage, r.Promoted, r.Sets?.map(s => s.Name).join(", ") || "–",
        ]);
        expect(row.querySelector("a")?.getAttribute("href")).toBe(r.Path);
        for (const s of r.Sets ?? []) expect(row.querySelector(`a[href="${s.Path}"]`)?.textContent).toBe(s.Name);
      }
      if (o.Kernel) expect(shown.textContent).toContain("Kernel " + o.Kernel);
      for (const p of o.Packages ?? []) expect(shown.textContent).toContain(p.name + " " + p.version);
      for (const h of o.ApprovedBy ?? []) expect(shown.textContent).toContain("@" + h);
      for (const w of o.Warnings ?? []) expect(shown.textContent).toContain("Warning: " + w);
      for (const v of o.History ?? []) expect(shown.textContent).toContain(`${v.State.Words} @${v.By} ${v.When} ${v.Note}`);
      expect([...shown.querySelectorAll<HTMLButtonElement>("form button[type=submit]")].map(b => b.value))
        .toEqual(o.Record || o.Change ? ["qualified", "not_qualified", ...(o.Revoke ? ["revoked"] : [])] : []);
      for (const m of o.Macs ?? []) {
        const row = shown.querySelector(`[id="${m.ID}"]`)!;
        expect(cells(row).slice(0, 4)).toEqual([m.Mac, m.Configuration, m.Run ? m.Run + " " + m.RunWords : "none", String(m.Runs)]);
        if (m.Run) expect(row.querySelector("a")?.getAttribute("href")).toBe(m.RunPath);
        expect(cells(row)[4]).toContain(m.Promoted || "not promoted");
        expect(!!row.querySelector("button")).toBe(m.MayPromote);
      }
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
    const select = root.querySelector("select")!;
    expect(select.value).toBe("m1-pro");
    expect([...select.options].filter(o => o.value).map(o => [o.value, o.textContent]))
      .toEqual(data.Macs!.map(m => [m.Name, m.Name + " · " + m.About]));
    const inputs = [...root.querySelectorAll<HTMLInputElement>("form input")];
    expect(inputs.filter(i => i.type === "radio").map(i => [i.value, i.checked]))
      .toEqual(["artifact", "current", ...(data.MaySource ? ["source"] : [])].map(k => [k, k === (data.Kernel || "artifact")]));
    expect(inputs.filter(i => i.type === "text").map(i => i.value))
      .toEqual([data.SHA, ...(data.MaySource ? [data.Source] : []), data.Cmdline, data.Timeout]);
    expect(root.querySelector("textarea")?.value).toBe(data.Scripts);
    const boxes = inputs.filter(i => i.type === "checkbox");
    expect(boxes.map(i => [i.checked, i.disabled])).toEqual([
      [true, true], ...(data.Offered ?? []).map(t => [t.Checked, false]), [data.ScriptsGUI, false],
    ]);
    data.Offered?.forEach((t, i) => expect(boxes[i + 1].closest("label")?.textContent).toContain(t.Name + " " + t.About));
    expect(root.textContent).toContain("lab upload FILE" + (data.Maintainer ? "" : " --for MAC"));
    expect(root.textContent).toContain("lab run " + data.GuideMac + " --kernel kernel-7.2.0-lab1.tar.zst --gui-test gui-smoke");
    expect(root.querySelector("form button")).toBeTruthy();
    if (account !== 1) expect((await callLabd(viewer, "DELETE /api/devices/{name}/lease", { params })).ok).toBe(true);
  }
});
