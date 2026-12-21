import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { missing } from "@/lib/performance/connected";
import { readPage as readBuild } from "@/app/(lab)/builds/[id]/data";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { axeViolations } from "./static-render";
import { seedPerformance, team, maintainer, volunteer } from "./perf-browser";
import performancePage from "@/app/(lab)/performance/page";
import configuration from "@/app/(lab)/performance/[board]/[cores]/page";
import builds from "@/app/(lab)/builds/page";
import build from "@/app/(lab)/builds/[id]/page";
import sets from "@/app/(lab)/builds/sets/page";
import set from "@/app/(lab)/builds/sets/[name]/page";
import candidates from "@/app/(lab)/candidates/page";
import candidate from "@/app/(lab)/candidates/[set]/page";
import boot from "@/app/(lab)/boot/page";
import releases from "@/app/(lab)/releases/page";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { startLabd, type Labd, admin } from "./labd";
import { callLabd, webItself } from "@/lib/labd/client";
import { type Viewer, signedOut } from "@/lib/labd/viewer";
import { load } from "@/app/(lab)/performance/data";
import { readAsk } from "@/lib/performance/ask";
import { cancelBuild, followLog } from "@/app/(lab)/builds/[id]/actions";
import { promoteMac, recordVerdict } from "@/app/(lab)/releases/actions";
import { rerun } from "@/app/(lab)/performance/actions";
import { bootIt, crashIt } from "@/app/(lab)/boot/actions";

let viewer: Viewer = signedOut;
vi.mock("@/lib/auth/session", () => ({viewerOf: async () => viewer}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/labd/viewer", async (original) => ({
  ...await original<typeof import("@/lib/labd/viewer")>(), currentViewer: async () => viewer,
}));
const buildID = "b1219-221030-9d8e";
const initial = "prefix" + "x".repeat(100000) + "✓\n";
const queuedID = "b1220-081500-1a2b";
let queuedLog: string;
let logFile: string;
let labd: Labd;
beforeAll(async () => {
  labd = await startLabd((data, ready) => {
    seedPerformance(data, ready);
    const db = new DatabaseSync(join(data, ready ? "reports.db" : "labd.db"));
    const older = "b".repeat(32);
    try {
      if (!ready) {
        const device = { id: "d-old", name: "older-mac", kind: "volunteer", volunteer: true, volunteer_id: volunteer.account,
          state: "offline", perf_key: older, publish: true };
        const devices = db.prepare("INSERT INTO devices(id,name,secret_hash,data) VALUES(?,?,?,?)");
        devices.run(device.id,device.name,"",JSON.stringify(device));
        const waiting = {...device, id:"d-wait", name:"waiting-mac", perf_key:"c".repeat(32)};
        devices.run(waiting.id,waiting.name,"",JSON.stringify(waiting));
        devices.run("d-free","free-mac","",JSON.stringify({id:"d-free",name:"free-mac",state:"offline",known_good:"6.18.1-1"}));
        const held = {id:"d-held",name:"held-mac",state:"offline",known_good:"6.18.1-1",
          lease:{holder:maintainer.handle,maintainer:maintainer.handle,account_id:maintainer.account,expires:new Date(Date.now()+3600000).toISOString()}};
        devices.run(held.id,held.name,"",JSON.stringify(held));
        db.prepare("UPDATE releases SET macs=? WHERE name='9.9'").run(JSON.stringify([{mac:"free-mac",passed_run:"passed-1"},{mac:"held-mac",passed_run:"passed-2"}]));
        logFile = join(data, "builds", buildID, "build.log");
        mkdirSync(join(data, "builds", buildID), { recursive: true });
        writeFileSync(logFile, initial);
        const queued = { id: queuedID, key: "k2", state: "queued", kind: "kernel" };
        db.prepare("INSERT INTO builds(id,key,created,state,data) VALUES(?,?,?,?,?)")
          .run(queued.id, queued.key, Date.now() * 1000, queued.state, JSON.stringify(queued));
        queuedLog = join(data, "builds", queuedID, "build.log");
        mkdirSync(join(data, "builds", queuedID), { recursive: true });
        return;
      }
      const now = Date.now() * 1000;
      db.prepare("INSERT INTO perf_macs(mac_key,kind,board,cpu_cores,gpu_cores,created_at) VALUES(?,?,?,?,?,?)")
        .run(older,"volunteer","j314s",10,16,now);
      db.prepare("INSERT INTO perf_values(mac_key,set_name,side,release_key,macos_version,macos_build,metric,value,unit,api,measured_at) SELECT ?,set_name,side,release_key,CASE side WHEN 'macos' THEN '27.1' ELSE '' END,CASE side WHEN 'macos' THEN '27B74' ELSE '' END,metric,value,unit,api,measured_at FROM perf_values").run(older);
      db.prepare("INSERT INTO perf_macs(mac_key,kind,board,cpu_cores,gpu_cores,created_at) VALUES(?,?,?,?,?,?)")
        .run("c".repeat(32),"volunteer","j314s",10,16,now);
      db.prepare("INSERT INTO perf_values(mac_key,set_name,side,release_key,macos_version,macos_build,metric,value,unit,api,measured_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run("c".repeat(32),"bench-1","macos","","27.1","27B74","coremark-single",100,"iterations/s","",now);
      for (let i = 2; i <= 5; i++) {
        const key = String(i).repeat(32);
        db.prepare("INSERT INTO perf_releases(release_key,kernel,verdict,position,created_at) VALUES(?,?,?,?,?)")
          .run(key, "6.18."+i+"-1","qualified",i,now);
        db.prepare("INSERT INTO perf_values(mac_key,set_name,side,release_key,metric,value,unit,measured_at,macos_version,macos_build,api,booted) VALUES(?,?,?,?,?,?,?,?,'','','',?)")
          .run("a".repeat(32),"bench-1","omarchy",key,"boot-time",i,"s",now,JSON.stringify({mesa:"1"}));
      }
    } finally { db.close(); }
  });
  vi.stubEnv("LAB_WEB_FIXTURES", undefined);
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
  vi.stubEnv("LAB_WEB_PASS_KEY", labd.keyFile);
  expect((await callLabd(webItself, "POST /api/web/sign-in", {body:admin})).ok).toBe(true);
}, 120000);
afterAll(async () => { await labd?.stop(); vi.unstubAllEnvs(); });

test("Performance gives the public no Mac names and offers the Admin the team answer", async () => {
  viewer = signedOut;
  expect(await load(readAsk({}))).toMatchObject({kind:"ok",data:{macs:{kind:"sign-in"}}});
  viewer = {signedIn:true,account:admin.account,session:"session-1",sessionBegan:new Date()};
  expect(await load(readAsk({}))).toMatchObject({kind:"ok",data:{macs:{kind:"ok",data:expect.any(Array)}}});
});
test("older stacks and boot times open and close by address", async () => {
  viewer = signedOut;
  const show = async (older: string, release = "") => new JSDOM(renderToStaticMarkup(await configuration({
    params: Promise.resolve({board:"j314s",cores:"10c-16g"}),
    searchParams: Promise.resolve({set:"bench-1",older,release,metric:"coremark-single"}),
  }))).window.document;
  const few = await show("");
  const all = await show("1");
  expect(few.querySelector('a[href*="older=1"]')?.textContent).toBe("Show older");
  expect(all.querySelector('input[name=older]')?.getAttribute("value")).toBe("1");
  expect([...all.links].find(a => a.textContent === "Show fewer")?.getAttribute("href")).toContain("set=bench-1");
  const oldest = all.querySelector('[aria-labelledby="stacks-title"] tbody tr:last-child th')!.textContent!;
  const selected = await show("1", oldest);
  const fewer = [...selected.links].find(a => a.textContent === "Show fewer")!;
  expect(fewer.getAttribute("href")).not.toContain("release="+oldest);
  expect(fewer.getAttribute("href")).toContain("metric=coremark-single");
  for (const [doc, n] of [[few,4],[all,5]] as const) {
    expect(doc.querySelectorAll('[aria-labelledby="only-title"] tbody tr:first-child td')).toHaveLength(n);
    expect(doc.querySelectorAll('[aria-labelledby="stacks-title"] tbody tr')).toHaveLength(n);
  }
});

test("opening a build reads a bounded tail and follows from its byte offset", async () => {
  viewer = {signedIn:true,account:admin.account,session:"session-1",sessionBegan:new Date()};
  const shown = await readBuild("/builds/"+buildID, buildID);
  if (!("data" in shown)) throw new Error(shown.sentence);
  expect(shown.data.log.join("").length).toBeLessThanOrEqual(65536);
  expect(shown.data.log[0].endsWith("✓")).toBe(true);
  expect(shown.data.offset).toBe(Buffer.byteLength(initial));
  appendFileSync(logFile, "next\n");
  expect(await followLog(buildID, shown.data.offset)).toMatchObject({ok:true,text:"next\n",offset:shown.data.offset+5});
});

test("follow completes a character across reads and advances past an invalid byte", async () => {
  viewer = {signedIn:true,account:admin.account,session:"session-1",sessionBegan:new Date()};
  writeFileSync(queuedLog, Buffer.from([0x41, 0xe2]));
  const shown = await readBuild("/builds/"+queuedID, queuedID);
  if (!("data" in shown)) throw new Error(shown.sentence);
  expect(shown.data.log).toEqual(["A"]);
  appendFileSync(queuedLog, Buffer.from([0x9c]));
  const more = await followLog(queuedID, shown.data.offset);
  if (!more.ok) throw new Error(more.sentence);
  expect(more.text).toBe("");
  appendFileSync(queuedLog, Buffer.from([0x93, 0xff]));
  const completed = await followLog(queuedID, more.offset);
  if (!completed.ok) throw new Error(completed.sentence);
  expect(completed).toMatchObject({text:"✓\ufffd",offset:5});
  appendFileSync(queuedLog, "B");
  expect(await followLog(queuedID, completed.offset)).toMatchObject({ok:true,text:"B",offset:6});
});

test("missing records are decided over the socket before streaming", async () => {
  viewer = {signedIn:true,account:admin.account,session:"session-1",sessionBegan:new Date()};
  expect(await missing("/builds/"+buildID, new URLSearchParams(), new Headers())).toBe(false);
  for (const path of ["/performance/missing/1c-1g", "/candidates/missing", "/builds/missing", "/builds/sets/missing"]) {
    expect(await missing(path, new URLSearchParams(), new Headers())).toBe(true);
  }
  expect(await missing("/performance/j314s/10c-16g", new URLSearchParams("set=bench-1"), new Headers())).toBe(false);
});

test("actions show the local lab's refusal for a missing record", async () => {
  viewer = {signedIn:true,account:admin.account,session:"session-1",sessionBegan:new Date()};
  for (const reply of [
    await rerun("absent","absent",true),
    await cancelBuild("absent",false),await followLog("absent",0),
    await recordVerdict("absent","qualified",false,"checked"),await promoteMac("absent","absent","absent",false),
    await crashIt("absent",true),await bootIt({mac:"absent",kernel:"current",sha:"",source:"",cmdline:"",tests:[],scripts:"",scriptsGUI:false,timeout:""}, true),
  ]) expect(reply).toMatchObject({sentence:expect.stringMatching(/absent|no such|no build/i)});
});

vi.mock("next/navigation", async () => ({
  ...(await import("./pages/mocks")).navigation,
  redirect: (to: string) => { throw new Error(to); },
}));
vi.mock("next/link", async () => ({ default: (await import("./pages/mocks")).Link }));

for (const [person,role,member,maintains] of [
  [null,"Signed out",false,false],
  [{account:1004,handle:"hedy"},"Signed in, no role",false,false],
  [volunteer,"External volunteer",false,false],
  [team,"M team member",true,false],
  [maintainer,"Maintainer",true,true],
  [admin,"Admin",true,true],
] as const) {
  test(`local lab pages for ${role}`, async () => {
    viewer = signedOut;
    if (person) {
      expect((await callLabd(webItself, "POST /api/web/sign-in", {body:person})).ok).toBe(true);
      viewer = {signedIn:true,account:person.account,session:"session-"+person.account,sessionBegan:new Date()};
    }
    const me = await callLabd(viewer, "GET /api/me", {});
    expect(me.ok && me.data.role).toBe(role);
    const props = {
      params: Promise.resolve({board:"j314s",cores:"10c-16g",id:"b1219-221030-9d8e",set:"edge-1",name:"aurora-7.2-rc3"}),
      searchParams: Promise.resolve({set:"bench-1",release:"6.18.1-1",open:"9.9"}),
    };
    for (const [page,visible] of [
      [performancePage,true],[configuration,true],[candidates,true],[candidate,true],
      [boot,member],[releases,member],[builds,maintains],[build,maintains],[sets,maintains],[set,maintains],
    ] as const) {
      const shown = page(props);
      if (!visible) {
        await expect(shown,page.name).rejects.toThrow(person ? "not found" : "/sign-in");
        continue;
      }
      const html = renderToStaticMarkup(await shown);
      const { window } = new JSDOM(`<!doctype html><html lang="en"><title>Lab</title><body>${html}</body></html>`, {runScripts:"outside-only",pretendToBeVisual:true});
      const root = window.document.body;
      expect(root.querySelector("h1"),page.name).toBeTruthy();
      expect(root.textContent,page.name).not.toContain("labd is not answering");
      if (page === performancePage) {
        expect(root.textContent).toContain("90");
        expect(root.textContent?.includes("Each Mac against macOS")).toBe(member);
        expect(root.textContent?.includes("Rerun Performance on lent-mac")).toBe(maintains);
        if (member) {
          const waiting = root.querySelector('[aria-label="Waiting for a macOS run"]');
          expect(waiting?.textContent).toContain("27B74");
          expect(waiting?.textContent).toContain("macOS 27.1");
          expect(waiting?.textContent).toContain("older-mac");
          expect(waiting?.textContent).toContain("waiting-mac");
          expect(waiting?.textContent).not.toContain("lent-mac");
        }
        if (!member) expect(root.innerHTML).not.toContain("lent-mac");
      }
      if (page === configuration) expect(root.querySelector('a[href="/results/models/j314s"]')).toBeTruthy();
      if (page === candidates) expect(root.querySelector('a[href^="/results/reports"]')).toBeTruthy();
      if (page === boot) {
        const answer = await callLabd(viewer, "GET /api/boot", {});
        if (!answer.ok) throw new Error("Boot refused");
        expect(answer.data.Admin).toBe(role === "Admin");
        const offered = (answer.data.Macs ?? []).map(m => m.Name);
        expect(offered).toEqual(role === "Admin" ? ["free-mac"] : role === "Maintainer" ? ["held-mac"] : []);
        expect([...root.querySelectorAll("select[aria-label=Mac] option")].map(o => o.getAttribute("value")).filter(Boolean)).toEqual(offered);
        expect(root.textContent).toContain(role === "Admin" ? "free, or leased by you" : maintains ? "those you lease" : "You hold no Lease");
      }
      if (page === build) {
        expect(root.querySelector('a[href^="/boot?"]')?.textContent).toBe("Boot this build on a Mac");
        const bootAnswer = await callLabd(viewer, "GET /api/boot", {});
        expect(root.textContent?.includes("as Admin, also on a free Mac")).toBe(bootAnswer.ok && bootAnswer.data.Admin);
      }
      if (page === releases) {
        expect(root.textContent).toContain("Record qualified");
        const answer = await callLabd(viewer, "GET /api/releases", {query:{open:"9.9"}});
        if (!answer.ok) throw new Error("Releases refused");
        const macs = answer.data.Rows?.find(r => r.Name === "9.9")?.Open?.Macs ?? [];
        expect(macs.filter(m => m.MayPromote).map(m => m.Mac)).toEqual(role === "Admin" ? ["free-mac"] : maintains ? ["held-mac"] : []);
        for (const m of macs) expect(window.document.getElementById(m.ID)?.textContent?.includes("Promote")).toBe(m.MayPromote);
      }
      expect(await axeViolations(window),page.name).toEqual([]);
      window.close();
    }
  },30000);
}

test("booting asks twice before submitting a job and the verdict changes only on confirmation", async () => {
  viewer = {signedIn:true,account:team.account,session:"session-8102",sessionBegan:new Date()};
  const form = {mac:"absent",kernel:"current",sha:"",source:"",cmdline:"",tests:[],scripts:"",scriptsGUI:false,timeout:""};
  expect(await bootIt(form, false)).toMatchObject({confirm: expect.stringContaining("absent")});
  expect(await recordVerdict("9.9","not_qualified",false,"needs work")).toMatchObject({ok:true,confirm:expect.stringContaining("9.9")});
  expect(await recordVerdict("9.9","not_qualified",true,"needs work")).toEqual({ok:true,done:true});
  expect(await recordVerdict("9.9","revoked",false,"needs work")).toMatchObject({ok:false,sentence:expect.stringContaining("Maintainer")});
});
