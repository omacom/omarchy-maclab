// The web's types of labd's API are the contract's: a change to
// api/openapi.yaml that is not written into lib/labd/contract.ts again stops
// the web's build.

import { parse } from "yaml";
import { pages } from "./walk";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const web = join(import.meta.dirname, "..");
const contract = join(web, "..", "api", "openapi.yaml");
const dir = mkdtempSync(join(tmpdir(), "contract-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Each test starts node once or more: a slow runner outlasts the default 5 s.
vi.setConfig({ testTimeout: 30_000 });

const script = (...args: string[]) =>
  spawnSync(process.execPath, [join(web, "scripts", "contract.mjs"), ...args], { encoding: "utf8" });

function changed(name: string, from: string, to: string): string {
  const text = readFileSync(contract, "utf8");
  expect(text).toContain(from);
  const path = join(dir, name);
  writeFileSync(path, text.replace(from, to));
  return path;
}

test("lib/labd/contract.ts is what the contract makes", () => {
  const ran = script("--check");
  expect(ran.stderr).toBe("");
  expect(ran.status).toBe(0);
});

test("the build and the typecheck check it first", () => {
  const { scripts } = JSON.parse(readFileSync(join(web, "package.json"), "utf8"));
  expect(scripts.build).toMatch(/^node scripts\/contract\.mjs --check && /);
  expect(scripts.typecheck).toMatch(/^node scripts\/contract\.mjs --check && /);
});

test("a contract changed and not written again fails the check", () => {
  for (const path of [
    changed("member.yaml", "        looked:\n          type: string\n", "        looked:\n          type: integer\n"),
    changed("route.yaml", "  /api/status:\n", "  /api/status-now:\n"),
    changed("relay.yaml", "      x-lab-credential: either\n      x-lab-relay: true\n", "      x-lab-credential: either\n"),
    changed("query-type.yaml", "        - name: offset\n          in: query\n          schema:\n            type: string\n", "        - name: offset\n          in: query\n          schema:\n            type: integer\n"),
    changed("query-required.yaml", "        - name: offset\n          in: query\n", "        - name: offset\n          in: query\n          required: true\n"),
    changed("words.yaml", "The lab's parts as labd last saw them", "The lab's parts as labd saw them last"),
  ]) {
    const ran = script("--check", "--contract", path);
    expect(ran.status, path).toBe(1);
    expect(ran.stderr).toMatch(/run `pnpm --filter web contract`/);
  }
});

test("a parameter's type and whether it is required are the contract's", () => {
  for (const [path, want] of [
    [changed("type.yaml", "        - name: offset\n          in: query\n          schema:\n            type: string\n", "        - name: offset\n          in: query\n          schema:\n            type: integer\n"), /offset\?: number;/],
    [changed("required.yaml", "        - name: offset\n          in: query\n", "        - name: offset\n          in: query\n          required: true\n"), /offset: string;/],
  ] as const) {
    const out = `${path}.ts`;
    expect(script("--contract", path, "--out", out).status).toBe(0);
    expect(readFileSync(out, "utf8")).toMatch(want);
  }
});

test("a part of a schema the script does not read is refused, not guessed at", () => {
  const path = changed("enum.yaml", "        looked:\n          type: string\n", "        looked:\n          type: string\n          enum: [a]\n");
  const ran = script("--contract", path, "--out", join(dir, "out.ts"));
  expect(ran.status).toBe(1);
  expect(ran.stderr).toMatch(/"enum" is no part of a schema/);
});

type Row = { route: string; page: string; json?: string[] };
const rows: Row[] = parse(readFileSync(contract, "utf8"))["x-lab-pages"];

const paths = pages.filter(([, access]) => access.includes("shown")).map(([path]) => path.split("?")[0]);

function walked(target: string) {
  const pattern = new RegExp("^" + target.replace(/\{[^}]+\}/g, "[^/]+") + "$");
  return paths.some(path => pattern.test(path));
}

const source = (file: string) => readFileSync(join(web, file), "utf8");
const app = "app/(lab)";

// A page and the components it renders, down to the one with the control.
function view(path: string, ...components: string[]) {
  const page = path.replaceAll("{", "[").replaceAll("}", "]");
  let text = source(app + (path === "Account menu" ? "/layout.tsx" : page + "/page.tsx"));
  for (const component of components) {
    const [tag, file] = component.split(" ");
    expect(text, path).toMatch(new RegExp("<" + tag + "[\\s>]"));
    text = source("components/" + file + ".tsx");
  }
  return { path, text };
}

function action(file: string, name: string, branch?: string) {
  const text = source(app + "/" + file + ".ts");
  const body = text.split("function " + name + "(")[1]?.split("\n}")[0];
  if (!body) throw new Error(file + " has no " + name);
  return branch ? body.split('case "' + branch + '":')[1]?.split("case ")[0] : body;
}

type View = ReturnType<typeof view>;
type Control = View & { call?: string };
const forms = new Map<string, Control>();

// The old form, where its control is offered, and the call behind it.
// Keep the handler and label on the same control, including when one
// component offers several actions or one action takes several choices.
beforeAll(() => {
  function add(route: string, { path, text }: View, call?: string) {
    forms.set("POST " + route, { path, text, call });
  }
  function bound(view: View, handler: string) {
    const tags = view.text.match(/<(?:Ask|Act)\b[\s\S]*?\/>|<Button\b[\s\S]*?<\/Button>/g) ?? [];
    return { ...view, text: tags.filter(tag => tag.includes(handler)).join("\n") };
  }
  function submit(view: View, handler: string) {
    const form = view.text.split("onSubmit={" + handler + "}")[1]?.split("</form>")[0] ?? "";
    return bound({ ...view, text: form }, 'type="submit"');
  }

  const bar = view("Account menu", "LabHeader lab-header", "Shell shell/bar");
  expect(source("app/auth/[...all]/route.ts")).toContain("export const POST = answer");
  expect(source("lib/auth/handler.ts")).toContain('case "POST /sign-out":');
  add("/sign-out", { ...bar, text: bar.text.split('action={withBase("/auth/sign-out")}')[1]?.split("</form>")[0] ?? "" });

  const reports = view("/results/reports", "ReportActions results/report-actions");
  const report = action("results/actions", "actOnReport");
  for (const act of ["hide", "show", "delete"]) {
    const step = reports.text.split("label: ").find(s => s.includes(`actOnReport(id, "${act}"`));
    const call = report.split("\n").find(line => line.includes(act === "delete" ? "/delete" : "${act}"));
    add("/reports/{id}/" + act, { ...reports, text: "label: " + step }, call?.replace("${act}", act));
  }
  const publish = view("/results/compares/{id}", "Publish results/publish");
  expect(publish.text).toContain("act: () => publishCompare(id)");
  add("/compares/{id}/publish", publish, action("results/actions", "publishCompare"));

  const me = view("/me", "AccountView me/account");
  const lend = view("/lend", "LendView lend/lend");
  lend.text = lend.text.split("function Approve(")[0];
  const confirm = view("/lend/confirm", "LendConfirmView lend/lend");
  for (const [route, component, name, control] of [
    ["/me/tokens", me, "makeToken", submit(me, "make")],
    ["/me/tokens/{token}/renew", me, "renewToken"],
    ["/me/tokens/{token}/revoke", me, "revokeToken"],
    ["/me/macs/{signin}/sign-out", me, "signMacOut"],
    ["/me/sign-out-everywhere", me, "signOutEverywhere"],
    ["/me/end-all-access", me, "endAllAccess"],
    ["/me/forget", me, "forget"],
    ["/lend/request", lend, "requestToLend", submit(lend, "submit")],
    ["/lend/request/withdraw", lend, "withdraw"],
    ["/lend/confirm", confirm, "checkCode", submit(confirm, "enter")],
    ["/lend/confirm/approve", confirm, "approve", submit(confirm, "send")],
    ["/lend/confirm/cancel", confirm, "cancel", bound(confirm, "onClick={cancel}")],
  ] as const) {
    const handler = "actions." + name;
    expect(view(component.path).text).toContain(handler);
    expect(component.text).toContain(handler);
    add(route, control ?? bound(component, handler), action(component === me ? "me/actions" : "lend/actions", name));
  }

  const mine = "MyMacsView my-macs/my-macs";
  const card = "MacCard my-macs/mac-card";
  const availability = "AvailabilityForm my-macs/availability";
  const myMac = view("/my-macs", mine, card);
  expect(view("/my-macs").text).toContain("act: myMacAct");
  for (const [route, act] of [
    ["pause", "pause"], ["resume", "resume"], ["limit", "limit"], ["remove-limit", "remove-limit"],
    ["leave", "leave"], ["reports/{id}/delete", "delete-report"], ["/macs/{name}/macos/at-mac", "at-mac"],
  ]) {
    add(route.startsWith("/") ? route : "/my-macs/{name}/" + route,
      bound(myMac, `act({ act: "${act}"`), action("my-macs/actions", "myMacAct", act));
  }
  expect(myMac.text).toContain('act({ act: "window"');
  add("/my-macs/{name}/window", bound(view("/my-macs", mine, card, availability), "save(body())"), action("my-macs/actions", "myMacAct", "window"));
  expect(view("/my-macs").text).toContain("done: pressDone");
  add("/compares/{id}/done", bound(myMac, "actions.done("), action("my-macs/actions", "pressDone"));
  expect(myMac.text).toContain("actions.setUpMacOS(");
  add("/my-macs/{name}/macos", bound(view("/my-macs", mine, card, "MacOSSetUp my-macs/macos-setup"), "await setUp()"), action("my-macs/actions", "setUpMacOS"));
  expect(view("/my-macs", mine).text).toContain("accept={actions.acceptTerms}");
  add("/my-macs/accept-terms", bound(view("/my-macs", mine, "TermsChanged my-macs/terms-changed"), "await accept("), action("my-macs/actions", "acceptTerms"));

  const mac = "MacView fleet/mac-view";
  const lease = view("/macs/{name}", mac, "LeaseControls fleet/lease");
  const [held, free] = lease.text.split(") : row.can_lease");
  const marks = view("/macs/{name}", mac, "Marks fleet/marks");
  const reset = view("/macs/{name}", mac, "HardReset fleet/live-screen");
  for (const [route, component, name, argument] of [
    ["lease", { ...lease, text: free }, "takeLease", "name, offerHours"],
    ["renew", { ...lease, text: held }, "takeLease", "name, offerHours"],
    ["release", lease, "endLease", "name)"], ["hard-reset", reset, "hardReset", "name, confirm"],
    ["handle", marks, "markHandle", "name, asked"], ["counted", marks, "markCounted", "name, true"],
  ] as const) {
    const control = bound(component, (route === "hard-reset" ? "act={(confirm)" : "act={()") + " => " + name + "(" + argument);
    add("/macs/{name}/" + route, control, action("fleet/actions", name));
  }
  expect(marks.text).toContain("=> changeWindow(");
  add("/macs/{name}/window", bound(view("/macs/{name}", mac, "Marks fleet/marks", availability), "save(body())"), action("fleet/actions", "changeWindow"));

  expect(view("/boot").text).toContain("boot={bootIt}");
  expect(action("boot/actions", "bootIt")).toContain("queue(form, confirmed)");
  const boot = view("/boot", "BootView boot/boot-view", "BootForm boot/boot-form");
  expect(boot.text).toContain("await boot(");
  add("/boot", bound(boot, 'type="submit"'), action("boot/actions", "queue"));

  const job = "JobView jobs/job-view";
  const jobs = view("/jobs/{id}", job, "JobActions jobs/job-actions");
  for (const [act, handler] of [["cancel", "setAsking(true)"], ["retry", "onClick={retry}"]]) {
    expect(jobs.text).toContain(act + "Job(job.id)");
    expect(action("jobs/[id]/actions", act + "Job")).toContain(`request(id, "${act}")`);
    const call = action("jobs/[id]/actions", "request").split("\n").find(line => line.includes("/{id}/" + act));
    add("/jobs/{id}/" + act, bound(jobs, handler), call);
  }
  const attendance = view("/jobs/{id}", job, "Attendance fleet/attendance");
  add("/jobs/{id}/publish", bound(attendance, 'finishJob(report, "report")'), action("fleet/actions", "finishJob", "report"));
  expect(view("/builds/{id}").text).toContain("cancel={cancelBuild.bind(");
  const build = view("/builds/{id}", "BuildView builds/build-view");
  add("/builds/{id}/cancel", bound(build, "send={cancel}"), action("builds/[id]/actions", "cancelBuild"));

  const releases = "ReleasesView releases/releases-view";
  const release = view("/releases", releases);
  expect(view("/releases").text).toContain("verdict: recordVerdict");
  expect(release.text).toContain("send={send.verdict.bind(");
  const verdict = view("/releases", releases, "VerdictForm releases/verdict-form");
  expect(verdict.text).toContain("{b.label}");
  add("/releases/{release}/verdict", verdict, action("releases/actions", "recordVerdict"));
  expect(view("/releases").text).toContain("promote: promoteMac");
  add("/releases/{release}/macs/{mac}/promote", bound(release, "send.promote.bind("), action("releases/actions", "promoteMac"));

  const people = "PeopleView people/people-view";
  const person = view("/people", people);
  expect(view("/people").text).toContain("send={peopleAct}");
  expect(action("people/actions", "peopleAct")).toContain("sendPeople(");
  expect(action("people/data", "requestOf")).toContain('post("/people", route, takes)');
  expect(action("people/data", "sendPeople")).toContain("requestOf(act, value, confirm).send()");
  const mark = view("/people", people, "MarkHandle people/mark-handle");
  expect(mark.text).toContain('send({ kind: "mark", as }');
  for (const [route, kind] of [
    ["mark", "mark"], ["{id}/m-team", "m-team"], ["{id}/m-team/remove", "m-team-remove"],
    ["{id}/maintainer", "maintainer"], ["{id}/maintainer/remove", "maintainer-remove"],
    ["{id}/request/approve", "approve"], ["{id}/request/decline", "decline"], ["{id}/cap", "cap"],
    ["{id}/block", "block"], ["{id}/unblock", "unblock"], ["{id}/forget", "forget"],
    ["{account}/end-all-access", "end-all"], ["{account}/tokens/{token}/revoke", "revoke"],
    ["{id}/macs/{signin}/sign-out", "sign-out"], ["{id}/leases/{mac}/end", "end-lease"],
    ["{id}/enrollments/{mac}/end", "end-enrollment"],
  ]) {
    const control = kind === "mark" ? bound(mark, 'mark("invite")') : bound(person, `kind: "${kind}"`);
    add("/people/" + route, control, action("people/data", "requestOf", kind));
  }
});

function checkControl({ route, page, json }: Row) {
  const [path, label, ...rest] = page.split(" · ");
  const where = route + " → " + page;
  expect(path === "Account menu" || walked(path), where).toBe(true);
  const form = forms.get(route);
  if (!form) throw new Error("No control for " + where);
  expect(form.path, where).toBe(path);
  expect(rest, where).toEqual([]);
  expect(label, where).toBeTruthy();
  const text = form.text.replaceAll("${name}", "{name}").replace(/\s+/g, " ");
  expect([
    `label="${label}"`, `label: "${label}"`, "label={`" + label + "`}",
    `> ${label} </Button>`, `>${label}</button>`, `"${label}"} </Button>`,
  ].some(words => text.includes(words)), where).toBe(true);
  if (route === "POST /sign-out") {
    expect(json).toBeUndefined();
    return;
  }
  expect(json, where).toHaveLength(1);
  const calls = form.call?.matchAll(/\b(?:callLabd|post|write|at)\((?:[^,\n]+, )?["`]([^"`]+)["`],/g);
  expect(Array.from(calls ?? [], match => match[1]), where).toContain(json![0]);
}

test.each(["Missing page · Missing button", "/me · Missing button", "/people · Make a Lab token", "/me · Revoke"])(
  "rejects %s as the replacement for POST /me/tokens",
  page => {
    const row = rows.find(r => r.route === "POST /me/tokens")!;
    expect(() => checkControl({ ...row, page })).toThrow();
  },
);

test("a different call from the same page cannot replace the control's call", () => {
  const row = rows.find(r => r.route === "POST /me/tokens")!;
  expect(() => checkControl({ ...row, json: ["POST /api/me/forget"] })).toThrow();
});

test("each page labd served leads to a page in the walk, a control or the deletion confirmation", () => {
  for (const row of rows) {
    const { route, page } = row;
    expect(page.trim(), route).not.toBe("");
    if (page.startsWith("labd keeps")) {
      expect(route).toMatch(/^(GET|POST) \/reports\/\{id\}(?:\/deletion)?$/);
      continue;
    }
    if (route.startsWith("POST ")) {
      checkControl(row);
      continue;
    }
    const target = route === "GET /my-macs/{name}" ? "/my-macs" : page.split(",")[0];
    expect(walked(target), route + " → " + target).toBe(true);
  }
});
