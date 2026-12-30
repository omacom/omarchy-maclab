import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Route } from "@/lib/labd/contract";
import { pages } from "./walk";
import { NextRequest } from "next/server";
import { beforeAll, expect, test } from "vitest";
import { proxy } from "@/proxy";

const origin = "https://lab.omarchy-mac.org";
test.each([
  ["/r/r1", "/results/reports/r1"],
  ["/reports/r1", "/results/reports/r1"],
  ["/matrix", "/results"],
  ["/macs", "/fleet"],
  ["/benchmarks", "/performance"],
  ["/results/models", "/models"],
  ["/results/models/j416c", "/models/j416c"],
  ...["features", "features/gpu", "gaps", "aurora", "data", "reports", "compares", "compares/c"].map(
    path => ["/" + path, "/results/" + path],
  ),
])("the old %s link carries its filters to %s", async (from, to) => {
  const query = "?show=leased&sort=-name";
  const response = await proxy(new NextRequest(origin + from + query));
  expect(response.status).toBe(307);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("location")).toBe(origin + to + query);
});

test("an old sign-in returns to sign-in without carrying the old code", async () => {
  const response = await proxy(new NextRequest(origin + "/auth/github/callback?state=old"));
  expect(response.status).toBe(307);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("location")).toBe(origin + "/sign-in");
});

test("the old page links leave deletion, forms and Docs alone", async () => {
  for (const request of [
    new NextRequest(origin + "/reports/r/deletion"),
    new NextRequest(origin + "/reports", { method: "POST", headers: { origin } }),
    new NextRequest(origin + "/models", { headers: { host: "docs.omarchy-mac.org" } }),
  ]) expect((await proxy(request)).headers.has("location")).toBe(false);
});

// Freeze the links and controls from before the switch, independently of
// the routes labd serves now.
const web = join(import.meta.dirname, "..");
type Row = { route: string; page: string; json?: Route[] };
const rows: Row[] = [
  { route: "GET /{$}", page: "/", json: ["GET /api/home", "GET /api/v1/matrix.json"] },
  { route: "GET /matrix", page: "/results", json: ["GET /api/matrix", "GET /api/v1/matrix.json"] },
  { route: "GET /gaps", page: "/results/gaps", json: ["GET /api/gaps"] },
  { route: "GET /features", page: "/results/features", json: ["GET /api/features"] },
  { route: "GET /features/{id}", page: "/results/features/{id}", json: ["GET /api/features/{id}"] },
  { route: "GET /models", page: "/models", json: ["GET /api/models"] },
  { route: "GET /models/{board}", page: "/models/{board}", json: ["GET /api/models/{board}"] },
  { route: "GET /aurora", page: "/results/aurora", json: ["GET /api/aurora", "GET /api/v1/aurora.json"] },
  { route: "GET /candidates", page: "/candidates", json: ["GET /api/candidates"] },
  { route: "GET /candidates/{set}", page: "/candidates/{set}", json: ["GET /api/candidates/{set}"] },
  { route: "GET /performance", page: "/performance", json: ["GET /api/performance", "GET /api/v1/performance.json"] },
  { route: "GET /performance/{board}/{cores}", page: "/performance/{board}/{cores}", json: ["GET /api/performance/{board}/{cores}", "GET /api/v1/performance.json"] },
  { route: "GET /benchmarks", page: "/performance" },
  { route: "GET /data", page: "/results/data", json: ["GET /api/data"] },
  { route: "GET /status", page: "/status", json: ["GET /api/status"] },
  { route: "GET /reports", page: "/results/reports", json: ["GET /api/results/reports", "GET /api/v1/reports.json", "GET /api/reports"] },
  { route: "GET /reports/{id}", page: "/results/reports/{id}", json: ["GET /api/results/reports/{id}", "GET /api/reports/{id}"] },
  { route: "GET /reports/{id}/deletion", page: "labd keeps the deletion confirmation" },
  { route: "POST /reports/{id}/deletion", page: "labd keeps the deletion confirmation" },
  { route: "POST /reports/{id}", page: "labd keeps the deletion confirmation" },
  { route: "POST /reports/{id}/hide", page: "/results/reports · Hide", json: ["POST /api/reports/{id}/hide"] },
  { route: "POST /reports/{id}/show", page: "/results/reports · Show", json: ["POST /api/reports/{id}/show"] },
  { route: "POST /reports/{id}/delete", page: "/results/reports · Delete", json: ["POST /api/reports/{id}/delete"] },
  { route: "GET /sign-in", page: "/sign-in" },
  { route: "GET /auth/github/callback", page: "/sign-in" },
  { route: "POST /sign-out", page: "Account menu · Sign out" },
  { route: "GET /sign-in/mac/{id}", page: "/sign-in/mac/{id}", json: ["GET /api/sign-in/mac/{id}", "POST /api/sign-in/mac/{id}/approve"] },
  { route: "GET /me", page: "/me", json: ["GET /api/me", "GET /api/me/account"] },
  { route: "POST /me/tokens", page: "/me · Make a Lab token", json: ["POST /api/me/tokens"] },
  { route: "POST /me/tokens/{token}/renew", page: "/me · Renew", json: ["POST /api/me/tokens/{token}/renew"] },
  { route: "POST /me/tokens/{token}/revoke", page: "/me · Revoke", json: ["POST /api/me/tokens/{token}/revoke"] },
  { route: "POST /me/macs/{signin}/sign-out", page: "/me · Sign out", json: ["POST /api/me/macs/{signin}/sign-out"] },
  { route: "POST /me/sign-out-everywhere", page: "/me · Sign out everywhere", json: ["POST /api/me/sign-out-everywhere"] },
  { route: "POST /me/end-all-access", page: "/me · End all access", json: ["POST /api/me/end-all-access"] },
  { route: "POST /me/forget", page: "/me · Ask to be forgotten", json: ["POST /api/me/forget"] },
  { route: "GET /terms", page: "/terms", json: ["GET /api/terms"] },
  { route: "GET /lend", page: "/lend", json: ["GET /api/lend"] },
  { route: "POST /lend/request", page: "/lend · Send a Request to lend", json: ["POST /api/lend/request"] },
  { route: "POST /lend/request/withdraw", page: "/lend · Withdraw", json: ["POST /api/lend/request/withdraw"] },
  { route: "GET /lend/confirm", page: "/lend/confirm", json: ["GET /api/lend/confirm"] },
  { route: "POST /lend/confirm", page: "/lend/confirm · Continue", json: ["POST /api/lend/confirm"] },
  { route: "POST /lend/confirm/approve", page: "/lend/confirm · Accept terms and lend this Mac", json: ["POST /api/lend/confirm/approve"] },
  { route: "POST /lend/confirm/cancel", page: "/lend/confirm · Cancel", json: ["POST /api/lend/confirm/cancel"] },
  { route: "POST /my-macs/accept-terms", page: "/my-macs · Accept", json: ["POST /api/my-macs/accept-terms"] },
  { route: "GET /my-macs", page: "/my-macs, or /fleet?show=mine for Team", json: ["GET /api/my-macs"] },
  { route: "GET /my-macs/{name}", page: "My Macs · named card, or Fleet filtered to mine with the Mac anchor" },
  { route: "POST /my-macs/{name}/window", page: "/my-macs · Save", json: ["POST /api/my-macs/{name}/window"] },
  { route: "POST /my-macs/{name}/pause", page: "/my-macs · Pause", json: ["POST /api/my-macs/{name}/pause"] },
  { route: "POST /my-macs/{name}/resume", page: "/my-macs · Resume", json: ["POST /api/my-macs/{name}/resume"] },
  { route: "POST /my-macs/{name}/limit", page: "/my-macs · Limit to Qualification", json: ["POST /api/my-macs/{name}/limit"] },
  { route: "POST /my-macs/{name}/remove-limit", page: "/my-macs · Remove limit", json: ["POST /api/my-macs/{name}/remove-limit"] },
  { route: "POST /my-macs/{name}/leave", page: "/my-macs · Leave", json: ["POST /api/my-macs/{name}/leave"] },
  { route: "POST /my-macs/{name}/macos", page: "/my-macs · Set up macOS", json: ["POST /api/my-macs/{name}/macos"] },
  { route: "POST /my-macs/{name}/reports/{id}/delete", page: "/my-macs · Delete", json: ["POST /api/my-macs/{name}/reports/{id}/delete"] },
  { route: "POST /macs/{name}/macos/at-mac", page: "/my-macs · I am at the Mac", json: ["POST /api/devices/{name}/macos/at-mac"] },
  { route: "POST /compares/{id}/done", page: "/my-macs · Done", json: ["POST /api/compares/{id}/done"] },
  { route: "GET /macs", page: "/fleet", json: ["GET /api/macs", "GET /api/my-macs"] },
  { route: "GET /macs/{name}", page: "/macs/{name}", json: ["GET /api/devices/{name}", "GET /api/devices/{name}/leases", "GET /api/devices/{name}/audit", "GET /api/devices/{name}/execs", "GET /api/devices/{name}/macos-runs", "GET /api/devices/{name}/screens", "GET /api/devices/{name}/screens/{file}", "GET /api/devices/{name}/logs", "POST /api/devices/{name}/screenshot", "GET /api/jobs", "GET /api/stream", "GET /api/macs/{name}", "GET /api/me"] },
  { route: "POST /macs/{name}/lease", page: "/macs/{name} · Take a Lease", json: ["POST /api/devices/{name}/lease"] },
  { route: "POST /macs/{name}/renew", page: "/macs/{name} · Renew", json: ["POST /api/devices/{name}/lease"] },
  { route: "POST /macs/{name}/release", page: "/macs/{name} · End the Lease", json: ["DELETE /api/devices/{name}/lease"] },
  { route: "POST /macs/{name}/hard-reset", page: "/macs/{name} · Hard reset", json: ["POST /api/macs/{name}/hard-reset"] },
  { route: "POST /macs/{name}/handle", page: "/macs/{name} · Mark {name}'s handle", json: ["PATCH /api/devices/{name}"] },
  { route: "POST /macs/{name}/counted", page: "/macs/{name} · Mark {name} Counted", json: ["POST /api/devices/{name}/counted"] },
  { route: "POST /macs/{name}/window", page: "/macs/{name} · Save", json: ["POST /api/macs/{name}/window"] },
  { route: "GET /boot", page: "/boot", json: ["GET /api/boot", "GET /api/devices"] },
  { route: "POST /boot", page: "/boot · Boot it", json: ["POST /api/jobs"] },
  { route: "GET /jobs", page: "/jobs", json: ["GET /api/jobs", "GET /api/job-list"] },
  { route: "GET /jobs/{id}", page: "/jobs/{id}", json: ["GET /api/jobs/{id}/view", "GET /api/jobs/{id}/log", "GET /api/jobs/{id}", "GET /api/jobs/{id}/files/{name...}"] },
  { route: "POST /jobs/{id}/cancel", page: "/jobs/{id} · Cancel", json: ["POST /api/jobs/{id}/cancel"] },
  { route: "POST /jobs/{id}/retry", page: "/jobs/{id} · Retry", json: ["POST /api/jobs/{id}/retry"] },
  { route: "POST /jobs/{id}/publish", page: "/jobs/{id} · Publish", json: ["POST /api/jobs/{id}/publish"] },
  { route: "GET /compares", page: "/results/compares", json: ["GET /api/compares", "GET /api/jobs"] },
  { route: "GET /compares/{id}", page: "/results/compares/{id}", json: ["GET /api/compares/{id}", "GET /api/jobs/{id}"] },
  { route: "POST /compares/{id}/publish", page: "/results/compares/{id} · Publish", json: ["POST /api/compares/{id}/publish"] },
  { route: "GET /builds", page: "/builds", json: ["GET /api/builds"] },
  { route: "GET /builds/{id}", page: "/builds/{id}", json: ["GET /api/builds/{id}", "GET /api/builds/{id}/log", "GET /api/builds/{id}/files/{name}", "GET /api/boot"] },
  { route: "POST /builds/{id}/cancel", page: "/builds/{id} · Cancel", json: ["POST /api/builds/{id}/cancel"] },
  { route: "GET /builds/sets", page: "/builds/sets", json: ["GET /api/sets"] },
  { route: "GET /builds/sets/{name}", page: "/builds/sets/{name}", json: ["GET /api/sets/{name}"] },
  { route: "GET /releases", page: "/releases", json: ["GET /api/releases", "GET /api/installed"] },
  { route: "POST /releases/{release}/verdict", page: "/releases · Record qualified", json: ["POST /api/installed/{release}/verdict"] },
  { route: "POST /releases/{release}/macs/{mac}/promote", page: "/releases · Promote", json: ["POST /api/installed/{release}/promote"] },
  { route: "GET /people", page: "/people", json: ["GET /api/people", "GET /api/people/{id}"] },
  { route: "POST /people/mark", page: "/people · Give an Invite", json: ["POST /api/people/mark"] },
  { route: "POST /people/{id}/m-team", page: "/people · Mark as M team", json: ["POST /api/people/{id}/m-team"] },
  { route: "POST /people/{id}/m-team/remove", page: "/people · Remove from M team", json: ["POST /api/people/{id}/m-team/remove"] },
  { route: "POST /people/{id}/maintainer", page: "/people · Make Maintainer", json: ["POST /api/people/{id}/maintainer"] },
  { route: "POST /people/{id}/maintainer/remove", page: "/people · Remove Maintainer", json: ["POST /api/people/{id}/maintainer/remove"] },
  { route: "POST /people/{id}/request/approve", page: "/people · Approve", json: ["POST /api/people/{id}/request/approve"] },
  { route: "POST /people/{id}/request/decline", page: "/people · Decline", json: ["POST /api/people/{id}/request/decline"] },
  { route: "POST /people/{id}/cap", page: "/people · Raise cap", json: ["POST /api/people/{id}/cap"] },
  { route: "POST /people/{id}/block", page: "/people · Block", json: ["POST /api/people/{id}/block"] },
  { route: "POST /people/{id}/unblock", page: "/people · Unblock", json: ["POST /api/people/{id}/unblock"] },
  { route: "POST /people/{id}/forget", page: "/people · Forget", json: ["POST /api/people/{id}/forget"] },
  { route: "POST /people/{account}/end-all-access", page: "/people · End all access", json: ["POST /api/people/{account}/end-all-access"] },
  { route: "POST /people/{account}/tokens/{token}/revoke", page: "/people · Revoke", json: ["POST /api/people/{account}/tokens/{token}/revoke"] },
  { route: "POST /people/{id}/macs/{signin}/sign-out", page: "/people · Sign out", json: ["POST /api/people/{id}/macs/{signin}/sign-out"] },
  { route: "POST /people/{id}/leases/{mac}/end", page: "/people · End Lease", json: ["POST /api/people/{id}/leases/{mac}/end"] },
  { route: "POST /people/{id}/enrollments/{mac}/end", page: "/people · End enrollment", json: ["POST /api/people/{id}/enrollments/{mac}/end"] },
];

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
  add("/sign-out", { ...bar, text: bar.text.split('action={"/auth/sign-out"}')[1]?.split("</form>")[0] ?? "" });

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
