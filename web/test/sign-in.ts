// Sign-in through the web, in a browser: the built web, a real labd built
// from this checkout, and the stand-in for GitHub (tools/fake-github). The
// browser is the machine's Chrome, driven headless with a profile of its own.
//
// The web is served on a loopback port and named http://lab.localhost:PORT
// (LAB_WEB_URL), which the browser sends to that port; the Docs address's
// name is sent to the same port.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import axe from "axe-core";
import { readFileSync, chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Browser, type BrowserContext, chromium, request, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { callLabd } from "../lib/labd/client";
import { forgetKey, mintPass } from "../lib/labd/pass";
import { signIn as signInToLabd } from "../lib/labd/sessions";
import type { Viewer } from "../lib/labd/viewer";
import { docsHost } from "../lib/docs/address";
import { matrixWidths, prepareResults, report, resultAccount, resultReaders, resultWrites, seed as seedResults } from "./results/browser";
import { maintainer, noRole, seedPerformance, team, volunteer } from "./perf-browser";
import { seed } from "./fleet-seed";
import { playedCharts } from "../lib/fleet/played";
import { fits, phone } from "./phone";
import { click, hydrated, oneVisible, press, readyMain, searchShortcut } from "./ready";
import { finishLending, seedWrites, lendingDecisions, personalWrites } from "./whole";
import { closed, held, records, publishedJob, requestState } from "./recorded";
import { accessible, answerFor, pages, walk } from "./walk";
import { frames, idleStreams } from "./live";
import { admin, ask, type Labd, startLabd } from "./labd";

const repo = join(import.meta.dirname, "..", "..");
const minute = 60_000;

export type Served = { listening: Promise<string>; said: () => string; stop: () => Promise<unknown> };

// The people of the stand-in for GitHub. ada is labd's Admin.
const linus = { account: 1005, handle: "linus" };
const grace = { account: 1002, handle: "grace" };
const bob = { account: 1003, handle: "bob" };
const hedy = { account: 1004, handle: "hedy" };

const readers = [admin, grace, bob, linus, ...resultReaders, team, maintainer, volunteer, noRole];

test("each person signing in has a distinct account and handle", () => {
  const people = [...readers, hedy];
  expect(new Set(people.map(p => p.account)).size).toBe(people.length);
  expect(new Set(people.map(p => p.handle)).size).toBe(people.length);
});

function seedPages(data: string, ready: boolean, rerun: boolean) {
  prepareResults(data, ready);
  seedPerformance(data, ready, rerun);
  seed(data, ready, volunteer.account);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

// The stand-in for GitHub, with the OAuth app's two files written into dir,
// where the web reads its secrets.
async function startGitHub(dir: string): Promise<{ url: string; stop: () => void }> {
  const bin = join(dir, "fake-github");
  execFileSync("go", ["build", "-o", bin, "./tools/fake-github"], { cwd: repo, stdio: "pipe" });
  const users = readers.map((u) => `${u.handle}:${u.account}`).concat(`${hedy.handle}:${hedy.account}:private`);
  const child: ChildProcess = spawn(bin, ["--listen", "127.0.0.1:0", "--files", dir, ...users.flatMap((u) => ["--user", u])], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  const url = await new Promise<string>((resolve, reject) => {
    const hear = (d: Buffer) => {
      said += d;
      const at = /on (http:\/\/127\.0\.0\.1:\d+) with/.exec(said);
      if (at) resolve(at[1]);
    };
    child.stdout?.on("data", hear);
    child.stderr?.on("data", hear);
    child.once("close", () => reject(new Error(`fake-github ended:\n${said}`)));
  });
  return { url, stop: () => void child.kill("SIGKILL") };
}

// labd's socket as the web reaches it, through a gate that can hold the
// web's polls for cuts: so a test says whether a poll runs between two
// steps, and not the clock. Each request is passed on whole, as HTTP.
async function labdGate(labdSocket: string, at: string) {
  let open = true;
  let waiting: (() => void)[] = [];
  // The polls labd has been asked and has not yet answered.
  let asking = 0;
  let calls = 0;
  let signOuts = 0;
  let streams = 0;
  let attempts = 0;
  let identities = 0;
  let refuseMe = false;
  let statuses = 0;
  let fleetReads = 0;
  let fleetAnswer: string | undefined;
  let modelReads = 0;
  const writes: string[] = [];
  let dark = false;
  const connected = new Set<() => void>();
  let failEnd = false;
  let holdEnd = false;
  let holdOpening = false;
  let statusWait: Promise<void> | undefined;
  let relays = 0;
  const server = createHttpServer(async (req, res) => {
    if (req.url === "/api/me") {
      identities++;
      if (refuseMe) return res.destroy();
    }
    if (req.url === "/api/stream") attempts++;
    if (req.url === "/api/macs") {
      fleetReads++;
      if (fleetAnswer) {
        res.setHeader("content-type", "application/json");
        res.end(fleetAnswer);
        return;
      }
    }
    if (req.url === "/api/models") modelReads++;
    if (req.method === "POST" && (req.url === "/api/perf/rerun" || req.url?.startsWith("/api/devices/study-pro/reset")))
      writes.push(req.url);
    if (req.url === "/api/status") {
      statuses++;
      await statusWait;
      if (dark) return res.destroy();
    }
    if (failEnd && req.url === "/api/web/sessions/ended") return res.destroy();
    // The poll's ask, not a sign-in's acknowledging of a cut it brought.
    const poll = req.method === "GET" && (req.url ?? "").startsWith("/api/web/cuts");
    if (!poll) calls++;
    if (poll && !open) await new Promise<void>((go) => waiting.push(go));
    if (poll) asking++;
    const on = httpRequest({ socketPath: labdSocket, method: req.method, path: req.url, headers: req.headers }, (answer) => {
      if (poll) asking--;
      if (req.method === "POST" && req.url === "/api/web/sessions/ended" && answer.statusCode === 200) signOuts++;
      if (req.url === "/api/stream" && answer.statusCode === 200) {
        streams++;
        relays++;
        const drop = () => res.destroy();
        connected.add(drop);
        res.once("close", () => {
          relays--;
          connected.delete(drop);
        });
        answer.once("close", () => streams--);
        answer.on("error", () => res.destroy());
        // labd has answered, but the web has received neither headers nor bytes.
        if (holdOpening) {
          answer.resume();
          return;
        }
      }
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res, { end: !(holdEnd && req.url === "/api/stream") });
    });
    on.on("error", () => {
      if (poll) asking--;
      res.destroy();
    });
    res.once("close", () => on.destroy());
    req.pipe(on);
  });
  server.listen(at);
  await new Promise((up) => server.once("listening", up));
  return {
    calls: () => calls,
    signOuts: () => signOuts,
    streams: () => streams,
    attempts: () => attempts,
    identities: () => identities,
    disconnectMe: (down: boolean) => { refuseMe = down; },
    statuses: () => statuses,
    fleetReads: () => fleetReads,
    showFleet: (answer?: string) => { fleetAnswer = answer; },
    modelReads: () => modelReads,
    writes,
    delayStatus: (wait?: Promise<void>) => { statusWait = wait; },
    holdOpening: (hold: boolean) => { holdOpening = hold; },
    dark: (down: boolean) => { dark = down; },
    drop: () => connected.forEach((drop) => drop()),
    relays: () => relays,
    failEnd: (fail: boolean) => { failEnd = fail; },
    holdEnd: (hold: boolean) => { holdEnd = hold; },
    // Holds every poll from now on, once labd has answered any it was asked.
    hold: async () => {
      open = false;
      await vi.waitFor(() => expect(asking).toBe(0), { timeout: 30_000, interval: 50 });
    },
    release: () => {
      open = true;
      for (const go of waiting) go();
      waiting = [];
    },
    close: () => {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  };
}

// A cookie's value as Better Auth signs it.
const signed = (value: string, key: string) =>
  encodeURIComponent(`${value}.${createHmac("sha256", key).update(value).digest("base64")}`);

// The machine's Chrome, if it has one.
async function chrome(): Promise<Browser | undefined> {
  try {
    return await chromium.launch({
      channel: "chrome",
      headless: true,
      // The Docs address is the real one's name, sent to this machine.
      args: [
        `--host-resolver-rules=MAP lab.localhost 127.0.0.1, MAP ${docsHost} 127.0.0.1`,
        "--disable-features=HttpsUpgrades",
      ],
    });
  } catch {
    return undefined;
  }
}

// The preview and root use separate sessions in one browser process.
let shared: Promise<Browser | undefined> | undefined;
afterAll(async () => { await (await shared)?.close(); });

const people = ["", admin.handle, maintainer.handle, team.handle, volunteer.handle, noRole.handle];
export function signingIn(
  base: string,
  serve: (port: number, env: Record<string, string>) => Served,
  mode: "browser" | "wire" | "hardening" = "browser",
) {
  const wire = mode === "wire";
  const hardening = mode === "hardening";
  const title = hardening ? "Hardening 10" : wire ? "live through the web" : `signing in with GitHub, in a browser, at ${base || "the root"}`;
  describe(title, { timeout: 3 * minute }, () => {
    let dir: string;
    let labd: Labd;
    let github: { url: string; stop: () => void };
    let web: Served;
    let gate: Awaited<ReturnType<typeof labdGate>>;
    let browser: Browser | undefined;
    let lab: string;
    let docs: string;
    let store: string;
    let secret: string;
    const contexts: BrowserContext[] = [];
    let addresses = 0;
    const addressOfBrowser = () => ({ "CF-Connecting-IP": `198.51.100.${++addresses}` });
    // labd's Admin, signed in to labd as the web signs a person in.
    let adminViewer: Viewer;

    let restart: () => Served;
    beforeAll(async () => {
      if (mode === "browser") {
        browser = await (shared ??= chrome());
        if (!browser && !process.env.CI) return;
        if (!browser) throw new Error("no Chrome to drive: CI runs these in one");
      }
      dir = mkdtempSync("/tmp/lab-sign-in-");
      labd = base && !wire ? await startLabd() : await startLabd((data, ready) => {
        seedPages(data, ready, mode === "browser" && !base);
        if (mode === "browser") seedWrites(data, ready);
      }, "m1-pro", mode === "browser");
      if (!base) seedResults(labd);
      github = await startGitHub(dir);
      secret = randomBytes(32).toString("base64");
      writeFileSync(join(dir, "auth-secret"), `${secret}\n`);
      chmodSync(join(dir, "auth-secret"), 0o600);
      store = join(dir, "data", "auth.db");
      gate = await labdGate(labd.socket, join(dir, "labd-gate.sock"));
      const port = await freePort();
      lab = hardening ? `http://127.0.0.1:${port}` : `http://lab.localhost:${port}`;
      docs = `http://${docsHost}:${port}`;
      restart = () => serve(port, {
        LAB_WEB_URL: lab,
        LAB_DOCS_DIR: join(repo, "web/test/fixtures/docs"),
        ...(base ? { LAB_WEB_SIGN_IN: "on" } : {}),
        LAB_WEB_GITHUB_URL: github.url,
        LAB_WEB_SECRETS: dir,
        LAB_WEB_AUTH_DB: store,
        LAB_WEB_LABD_SOCKET: join(dir, "labd-gate.sock"),
        LAB_WEB_PASS_KEY: labd.keyFile,
      });
      web = restart();
      await web.listening;
      if (hardening) return;
      // This process asks labd as the web does: as its Admin.
      process.env.LAB_WEB_LABD_SOCKET = labd.socket;
      process.env.LAB_WEB_PASS_KEY = labd.keyFile;
      forgetKey();
      const signedIn = await signInToLabd(admin.account, admin.handle, async () => ({
        signedIn: true as const,
        account: admin.account,
        session: "the-admin-of-a-test",
        sessionBegan: new Date(),
      }));
      if (!signedIn.ok) throw new Error(`the Admin was not signed in: ${JSON.stringify(signedIn.called)}`);
      adminViewer = signedIn.session;
    }, 5 * minute);

    afterEach(async () => {
      if (!contexts.length) return;
      // Closing a context closes every page it owns, even after a failed check.
      await Promise.all(contexts.splice(0).map(context => context.close()));
      await expect.poll(() => [gate.streams(), gate.relays()], { timeout: 5000 }).toEqual([0, 0]);
    });

    afterAll(async () => {
      gate?.release();
      await web?.stop();
      await gate?.close();
      github?.stop();
      await labd?.stop();
      delete process.env.LAB_WEB_LABD_SOCKET;
      delete process.env.LAB_WEB_PASS_KEY;
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    const at = (path: string) => `${lab}${base}${path}`;

    if (hardening) {
      test("the web refuses a cross-site post before labd and keeps the return address at the lab", async (t) => {
        const person = await request.newContext({ baseURL: lab, maxRedirects: 0 });
        t.onTestFinished(() => person.dispose());
        const elsewhere = "https://elsewhere.example";
        const start = (back: string) =>
          person.post("/auth/sign-in/social", { headers: { Origin: lab }, form: { return: back } });
        for (const back of [elsewhere, "//elsewhere.example", "/x/..//elsewhere.example"]) {
          expect((await start(back)).status()).toBe(400);
        }

        // Follow only the stand-in and the lab, checking each address before going on.
        const first = await start("/status");
        expect(first.status()).toBe(303);
        const approve = new URL(first.headers().location);
        expect(approve.origin).toBe(github.url);
        approve.searchParams.set("as", String(grace.account));
        const callback = new URL((await person.get(approve.href)).headers().location);
        expect(callback.origin).toBe(lab);
        const back = await person.get(callback.href);
        expect(back.headers().location).toBe(at("/status"));
        const hasSession = async () => (await person.storageState()).cookies.some((c) => c.name === "lab.session_token");
        expect(await hasSession()).toBe(true);

        // Both posts use the same cookie jar. Only the origin changes.
        const post = (origin: string) => person.post("/auth/sign-out", { headers: { Origin: origin } });
        const before = gate.calls();
        const refused = await post(elsewhere);
        expect(refused.status()).toBe(403);
        expect(await refused.text()).toMatch(/only from a page of the Lab address/);
        expect(gate.calls()).toBe(before);
        const ended = gate.signOuts();
        expect((await post(lab)).status()).toBe(303);
        expect(gate.signOuts()).toBe(ended + 1);
        expect(await hasSession()).toBe(false);
      });
      return;
    }

    // A browser of its own, at an address of its own, as the tunnel names it.
    async function newBrowser(): Promise<Page> {
      const context = await browser!.newContext({ extraHTTPHeaders: addressOfBrowser() });
      contexts.push(context);
      return context.newPage();
    }

    // Signs in as one of the stand-in's people, from the header's link on
    // the page back.
    // atGitHub runs while the browser is at GitHub, before it comes back.
    // The fallback link has no return address.
    const signInLink = (page: Page) => page.locator("header").getByRole("link", { name: "Sign in", exact: true })
      .and(page.locator('a[href*="?return="]'));

    async function signIn(page: Page, who: { handle: string }, back = "/status?from=header", atGitHub = () => {}) {
      await page.goto(at(back));
      if (!base) {
        const link = await hydrated(signInLink(page));
        await link.click();
      }
      const submit = await oneVisible(page.getByRole("button", { name: "Sign in with GitHub" }));
      await submit.click();
      const approve = page.getByRole("link", { name: `Sign in as @${who.handle}` });
      await approve.waitFor();
      atGitHub();
      await approve.click();
      await page.waitForLoadState("load");
      if (!base) await oneVisible(page.locator("header"));
    }

    const header = async (page: Page) => (await oneVisible(page.locator("header"))).innerText();
    const accountButton = (page: Page, name = /^Account for @/) =>
      page.locator("header").getByRole("button", { name });

    const rows = (table: string) => {
      const db = new DatabaseSync(store, { readOnly: true });
      try {
        return db.prepare(`SELECT * FROM "${table}"`).all() as Record<string, unknown>[];
      } finally {
        db.close();
      }
    };
    const userOf = (account: number) => {
      const a = rows("account").find((r) => r.accountId === String(account));
      return a ? rows("user").find((u) => u.id === a.userId) : undefined;
    };
    const sessionsOf = (account: number) => {
      const u = userOf(account);
      return u ? rows("session").filter((s) => s.userId === u.id) : [];
    };

    async function asAdmin(route: "block" | "forget" | "end-all-access", account: number) {
      const called =
        route === "block"
          ? await callLabd(adminViewer, "POST /api/people/{id}/block", { params: { id: String(account) }, body: { reason: "a test", confirm: true } })
          : route === "forget"
            ? await callLabd(adminViewer, "POST /api/people/{id}/forget", { params: { id: String(account) }, body: { confirm: true } })
            : await callLabd(adminViewer, "POST /api/people/{account}/end-all-access", { params: { account: String(account) }, body: { confirm: true } });
      expect(called.ok, JSON.stringify(called)).toBe(true);
    }

    // Whether labd still takes a pass that names the session.
    async function labdTakes(account: number, session: Record<string, unknown>) {
      const holder = { account, session: String(session.id), sessionBegan: new Date(String(session.createdAt)) };
      const answer = await ask(labd.socket, "/api/me", { "X-Lab-Web-Pass": await mintPass(holder, "GET", "/api/me") });
      return answer.status === 200 && JSON.parse(answer.body).signed_in === true;
    }

    if (!base && !wire) {
      for (const look of ["heatmap", "table"] as const) {
        test("The compatibility matrix fits the window as a " + look, async t => {
          if (!browser) t.skip();
          const page = await newBrowser();
          await page.goto(at(look === "table" ? "/results?view=table" : "/results"));
          await matrixWidths(page, look);
        });
      }

      const roles = ["Signed out", "Admin", "Maintainer", "M team member", "External volunteer", "Signed in, no role"];
      for (const account of [0, 5, 4, 3, 2, 1])
        test("Every page as " + roles[account], async (t) => {
          if (!browser) t.skip();
          const recorded = records(labd);
          await recorded("the public report before Admin deletes it", "EXISTS(SELECT 1 FROM published.reports WHERE public_id=? AND hidden_at IS NULL)", report);
          await recorded("the private Compare before Admin publishes it", "SELECT json_extract(data,'$.result.compare.published') IS NULL FROM jobs WHERE id='c-private'");
          const page = await newBrowser();
          await page.setViewportSize(phone);
          await page.context().addInitScript({ path: join(repo, "web/node_modules/axe-core/axe.min.js") });
          if (account) {
            await signIn(page, { handle: people[account] });
            await page.getByRole("button", { name: `Account for @${people[account]} · ${roles[account]} ·` }).waitFor();
          }
          await walk(page, at, account, labd);
          if (account === 1) {
            await resultWrites(page, await newBrowser(), at, labd);
            await accessible(page, "deleted report");
          }
        });

      for (const account of [0, 5]) test("Models refreshes without a stream for " + roles[account], async t => {
        if (!browser) t.skip();
        const page = await newBrowser();
        if (account) {
          await signIn(page, noRole);
          await accountButton(page).waitFor();
        }
        await page.clock.install();
        const attempts = gate.attempts();
        await page.goto(at("/results/models"));
        await page.getByRole("status", { name: "Updates every minute" }).waitFor();
        await oneVisible(page.locator("#lineup"));
        const before = gate.modelReads();
        await page.clock.fastForward(minute);
        await expect.poll(gate.modelReads).toBeGreaterThan(before);
        expect(gate.attempts()).toBe(attempts);
      });

      // Mutations follow all six reads. A verdict changes the next viewer's
      // buttons, and a Lease changes which Macs Boot offers.
      for (const account of [5, 4, 3, 2, 1])
        test("Writes as " + roles[account], async (t) => {
          if (!browser) t.skip();
          const recorded = records(labd);
          if (account === 1) {
            await recorded("the M team took the Lease for Admin to end", held);
            await recorded("the Volunteer saved Closed before Admin changes the window", closed);
            await recorded("joshua withdrew the first request before Admin changes roles", requestState, "withdrawn");
          }
          const page = await newBrowser();
          await page.setViewportSize(phone);
          await signIn(page, { handle: people[account] });
          await accountButton(page).waitFor();
          await personalWrites(page, at, account, labd, gate.drop, gate.writes);
          if (account === 1) await lendingDecisions(page, at, async () => {
            const applicant = await newBrowser();
            await signIn(applicant, noRole);
            await accountButton(applicant).waitFor();
            return applicant;
          }, labd);
          await page.close();
        });
    }

    if (wire) {
      // Follow the same sign-in over loopback without a browser's limit
      // on simultaneous connections to one origin.
      async function cookieFor(handle: string) {
        const webURL = await web.listening;
        const address = addressOfBrowser();
        const start = await fetch(webURL + base + "/auth/sign-in/social", {
          method: "POST", redirect: "manual", headers: { origin: lab, ...address },
          body: new URLSearchParams({ return: "/status" }),
        });
        expect(start.status).toBe(303);
        const cookies = (r: Response) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
        const location = new URL(start.headers.get("location")!);
        expect(location.origin).toBe(github.url);
        const choices = await (await fetch(location)).text();
        const href = choices.match(new RegExp('href="([^"]+)">Sign in as @' + handle + '<'))![1];
        const approved = await fetch(github.url + href.replaceAll("&amp;", "&"), { redirect: "manual" });
        const back = new URL(approved.headers.get("location")!);
        const signedIn = await fetch(webURL + back.pathname + back.search, {
          redirect: "manual", headers: { ...address, cookie: cookies(start) },
        });
        expect(cookies(signedIn).includes("session_token=")).toBe(true);
        return cookies(signedIn);
      }

      if (!base) {
        test("Results and Performance share a lab before anyone signs in", async () => {
          for (const path of ["/api/results/reports", "/api/performance?set=bench-1"]) {
            expect((await ask(labd.socket, path)).status, path).toBe(200);
          }
        });

        test.each([0, 5, 4, 3, 2, 1])("Fleet HTTP status as viewer %i", async (account) => {
          const cookie = account ? await cookieFor(people[account]) : "";
          for (const [path, access] of pages) {
            if (!["/", "/status", "/terms", "/lend", "/me", "/lend/confirm", "/sign-in/mac/expired", "/people",
              "/fleet", "/macs/vol-air", "/jobs", "/jobs/j-test", "/macs/m1-pro", "/jobs/missing",
              ...(!account ? ["/sign-in", "/results/compares"] : [])].includes(path)) continue;
            const answer = answerFor(access, account);
            const res = await fetch((await web.listening) + path, { headers: { cookie }, redirect: "manual" });
            expect(res.status, path).toBe(answer === "sign-in" ? 307 : answer === "missing" ? 404 : 200);
            if (answer === "sign-in") expect(res.headers.get("location")).toContain("/sign-in");
            const html = await res.text();
            if (answer !== "shown") continue;
            expect(html.includes("labd is not answering"), path).toBe(false);
            if (path === "/me") expect(html.includes("@" + people[account])).toBe(true);
            if (account === 4 && path === "/fleet") expect(html).toContain('href="/lend"');
            if (/^\/(fleet|macs|jobs)/.test(path)) expect(html, path).toContain(path === "/macs/m1-pro" ? "m1-pro" : "vol-air");
          }
        });

        test("only a confirmed Hard reset reaches the simulated port", async () => {
          const route = "POST /api/macs/{name}/hard-reset";
          const reset = (confirm: string) => callLabd(adminViewer, route, { params: { name: "m1-pro" }, body: { confirm } });
          const first = await reset("");
          if (!first.ok || !("confirm" in first.data)) throw Error("no confirmation");
          expect(first.data.confirm).toContain("m1-pro");
          expect(labd.resets()).toBe(0);
          expect((await reset(first.data.confirm)).ok).toBe(true);
          expect(labd.resets()).toBe(1);
        });

        test("the Boot links on a Fleet Mac and Jobs open the connected form", async () => {
          const cookie = await cookieFor(people[1]);
          const get = async (path: string) => {
            const res = await fetch((await web.listening) + path, { headers: { cookie }, redirect: "manual" });
            expect(res.status, path).toBe(200);
            return res.text();
          };
          for (const path of ["/macs/m1-pro", "/jobs"]) {
            const href = (await get(path)).match(/href="(\/boot[^"]*)"[^>]*>Boot a kernel<\/a>/)?.[1];
            expect(href).toBe(path === "/jobs" ? "/boot" : "/boot?mac=m1-pro");
            expect(await get(href!)).toContain("Stage, boot once, test, restore.");
          }
        });

      }

      test.each([
        ["signed out", null, 307],
        ["no role", linus, base ? 403 : 404],
        ["Volunteer", volunteer, base ? 403 : 200],
        ["M team", team, 303],
        ["Maintainer", maintainer, 303],
        ["Admin", admin, 303],
      ] as const)("My Macs links for %s", async (_, person, status) => {
        const cookie = person ? await cookieFor(person.handle) : "";
        const url = await web.listening + base;
        for (const suffix of ["", "/lent-mac"]) {
          const path = "/my-macs" + suffix + "?sort=-name&show=leased&state=ready";
          const page = await fetch(url + path, { headers: { cookie }, redirect: "manual" });
          const notice = suffix && status === 200;
          expect(page.status).toBe(notice ? 303 : status);
          const location = page.headers.get("location");
          if (status === 303) {
            expect(location).toBe(lab + base + "/fleet?sort=-name&show=mine&state=ready" + (suffix ? "#mac-lent-mac" : ""));
            expect(page.headers.get("cache-control")).toBe("private, no-store");
          } else if (status === 307) {
            const signIn = new URL(location!, lab);
            expect(signIn.pathname).toBe(base + "/sign-in");
            expect(signIn.searchParams.get("return")).toBe(path);
          } else if (notice) {
            expect(page.headers.get("cache-control")).toBe("private, no-store");
            expect(new URL(location!, lab).hash).toBe("#mac-lent-mac");
          } else if (status === 200) {
            expect(await page.text()).toContain("lent-mac");
          } else expect(location).toBeNull();
          if (!page.bodyUsed) await page.body?.cancel();
        }
        if (status === 303) {
          const bad = await fetch(url + "/my-macs/bad%2Fname", { headers: { cookie }, redirect: "manual" });
          expect(bad.status).toBe(404);
          await bad.body?.cancel();
        }
      });

      if (base) {
        test("every built route checks the preview before pages, prefetches and actions", async () => {
          const routes = Object.values(JSON.parse(readFileSync(join(repo, "web/.next/app-path-routes-manifest.json"), "utf8"))) as string[];
          expect(routes).toEqual(expect.arrayContaining(["/", "/live", "/status", "/docs/search"]));
          const url = await web.listening + base;
          const address = addressOfBrowser();
          const check = async (cookie = "") => {
            for (const route of [...routes, "/relay/api/devices", "/docs", "/auth/viewer"]) {
              const path = route.replace(/\[+[^/]+?\]+/g, "x");
              const requests: Record<string, string>[] = [{}, { RSC: "1", "Next-Router-Prefetch": "1" }, { "Next-Action": "0123abcd", Origin: lab }];
              for (const headers of requests) {
                const action = "Next-Action" in headers;
                const target = url + (path === "/" ? "" : path);
                const ask = (at: string) => fetch(at, {
                  method: action ? "POST" : "GET",
                  headers: { ...address, cookie, ...headers },
                  redirect: "manual",
                });
                let answer = await ask(target);
                // A prefetch can be redirected to its cache key before the proxy.
                const to = new URL(answer.headers.get("location") ?? "", target);
                if (headers.RSC && answer.status === 307 && to.searchParams.has("_rsc")) {
                  expect(to.origin + to.pathname).toBe(target);
                  await answer.body?.cancel();
                  answer = await ask(to.href);
                }
                if (path === "/" && !cookie && !action && answer.status === 200) {
                  expect(await answer.text()).toContain(headers.RSC ? '"s":"sign-in"' : "Sign in with GitHub");
                } else if (path === "/sign-in" && !action) {
                  expect([200, 307]).toContain(answer.status);
                } else if (answer.status === 307) {
                  expect(new URL(answer.headers.get("location")!, lab).pathname, path).toBe("/next/sign-in");
                } else {
                  expect(answer.status, path).toBe(403);
                }
                if (!answer.bodyUsed) await answer.body?.cancel();
              }
            }
          };
          await check();
          const cookie = await cookieFor(grace.handle);
          await check(cookie);
          const forged = Buffer.from(JSON.stringify({
            preview: true, role: "Admin", handle: admin.handle, sections: [],
          })).toString("base64url");
          const signIn = await fetch(url + "/sign-in", { headers: { cookie, "X-Lab-Shell": forged }, redirect: "manual" });
          expect(await signIn.text()).not.toContain("Account for @" + admin.handle);
          const headers = { cookie, "X-Lab-Shell": forged };
          for (const [method, path] of [
            ["HEAD", "/status"], ["OPTIONS", "/status"], ["GET", "/status"],
            ["GET", "//status"], ["GET", "/status/"], ["GET", "/STATUS"], ["GET", "/%73tatus"],
          ]) {
            let answer = await fetch(url + path, { method, headers, redirect: "manual" });
            if (answer.status === 308) {
              const to = new URL(answer.headers.get("location")!, url);
              expect(to.pathname).toBe(base + "/status");
              await answer.body?.cancel();
              answer = await fetch(url + "/status", { method, headers, redirect: "manual" });
            }
            expect(answer.status, method + " " + path).toBe(403);
            expect(answer.headers.get("cache-control")).toBe("private, no-store");
            await answer.body?.cancel();
          }
          const role = await callLabd(adminViewer, "POST /api/people/{id}/m-team", { params: { id: String(grace.account) } });
          expect(role.ok).toBe(true);
          const asTeam = (path: string) => fetch(url + path, { headers, redirect: "manual" });
          gate.disconnectMe(true);
          try {
            const down = await asTeam("/status");
            expect(down.status).toBe(403);
            expect(await down.text()).toBe("The lab could not confirm access.\n");
          } finally {
            gate.disconnectMe(false);
          }
          const before = gate.identities();
          const status = await asTeam("/status");
          expect(status.status).toBe(200);
          const html = await status.text();
          expect(html).toContain("M team member");
          expect(html).not.toContain("Account for @" + admin.handle);
          expect([...status.headers.keys()].some((key) => key.includes("x-lab-shell"))).toBe(false);
          expect(gate.identities() - before).toBe(1);
          expect((await asTeam("/people")).status).toBe(404);
          expect((await asTeam("/relay/api/devices")).status).toBe(200);
          expect((await asTeam("/relay/api/people")).status).toBe(404);
          expect((await asTeam("/docs/%73earch")).status).toBe(404);
          const removed = await callLabd(adminViewer, "POST /api/people/{id}/m-team/remove", {
            params: { id: String(grace.account) }, body: { confirm: true },
          });
          expect(removed.ok).toBe(true);
          expect((await asTeam("/status")).status).toBe(403);
        });
        return;
      }

      test("the root sends a signed-out person back to the requested section after sign-in", async () => {
        const url = await web.listening;
        const page = await fetch(url + "/fleet?mac=m1", { redirect: "manual" });
        expect(page.status).toBe(307);
        expect(new URL(page.headers.get("location")!, lab).searchParams.get("return")).toBe("/fleet?mac=m1");
        const cookie = await cookieFor(hedy.handle);
        const hidden = await fetch(url + "/fleet", { headers: { cookie }, redirect: "manual" });
        expect(hidden.status).toBe(404);
        const home = await fetch(url, { headers: { cookie } });
        expect(await home.text()).toContain("Ask a Maintainer");
      });

      test("Results names each signed-in viewer on the account button", async () => {
        const { JSDOM } = await import("jsdom");
        for (const person of [...resultReaders, admin]) {
          const cookie = await cookieFor(person.handle);
          const page = await fetch(await web.listening + "/results", { headers: { cookie }, redirect: "manual" });
          expect(page.status).toBe(200);
          const doc = JSDOM.fragment(await page.text());
          const button = doc.querySelector('header button[aria-label^="Account for @"]');
          expect(button?.getAttribute("aria-label")).toContain(resultAccount(person));
        }
      });

      test("Performance streams one finished page per viewer", async () => {
        const { JSDOM } = await import("jsdom");
        for (const person of [volunteer, team, maintainer]) {
          const cookie = await cookieFor(person.handle);
          const page = await fetch(await web.listening + "/performance?set=bench-1", { headers: { cookie } });
          expect(page.status).toBe(200);
          // Before scripts swap the loading page out, the finished page is hidden.
          const doc = JSDOM.fragment(await page.text());
          const titles = [...doc.querySelectorAll("main h1")];
          expect(titles.filter(h => !h.closest("[hidden]"))).toHaveLength(1);
          const finished = titles.filter(h => !h.closest('[aria-busy="true"]'));
          expect(finished.map(h => h.textContent)).toEqual(["Performance"]);
          if (titles.length > 1) expect(finished[0].closest("[hidden]")).not.toBeNull();
        }
      });

      async function follow(cookie: string) {
        const response = await fetch(await web.listening + "/live", {
          headers: { cookie }, signal: AbortSignal.timeout(minute),
        });
        expect(response.status).toBe(200);
        const reader = response.body!.getReader();
        expect((await reader.read()).done).toBe(false);
        let ended = false;
        void reader.closed.catch(() => {}).finally(() => { ended = true; });
        void reader.read().catch(() => {});
        return () => ended;
      }

      async function opening(cookie: string) {
        const before = gate.relays();
        gate.holdOpening(true);
        try {
          const response = fetch(await web.listening + "/live", {
            headers: { cookie }, signal: AbortSignal.timeout(minute),
          });
          await expect.poll(gate.relays).toBe(before + 1);
          return { response };
        } finally {
          gate.holdOpening(false);
        }
      }

      test("signed out, Status refreshes without a stream and the relay refuses a direct request", async () => {
        const url = await web.listening;
        const before = gate.attempts();
        const status = await fetch(url + "/status");
        expect(await status.text()).toContain('data-live="refresh-only"');
        expect((await fetch(url + "/live")).status).toBe(401);
        expect((await fetch(url + "/live", { method: "HEAD" })).status).toBe(405);
        expect(gate.attempts()).toBe(before);
      });

      test.each([true, false])("sign-out ends both relays, lab reached: %s", async (reached) => {
        const cookie = await cookieFor(admin.handle);
        const other = await follow(await cookieFor(admin.handle));
        const a = await follow(cookie);
        const b = await follow(cookie);
        const openingStream = await opening(cookie);
        gate.failEnd(!reached);
        const out = await fetch(await web.listening + "/auth/sign-out", {
          headers: { cookie, origin: lab }, method: "POST", redirect: "manual",
        }).finally(() => gate.failEnd(false));
        expect(out.status).toBe(reached ? 303 : 503);
        expect((await openingStream.response).status).toBe(503);
        if (!reached) expect(await out.text()).toContain("could not reach the lab");
        expect(out.headers.getSetCookie().some((c) => c.includes("session_token=;"))).toBe(true);
        await expect.poll(() => [a(), b(), other(), gate.streams(), gate.relays()], { timeout: 2000 })
          .toEqual([true, true, false, 1, 1]);
        gate.drop();
        await expect.poll(() => [other(), gate.streams(), gate.relays()]).toEqual([true, 0, 0]);
        expect((await fetch(await web.listening + "/live", { headers: { cookie } })).status).toBe(401);
      });

      test("End all access and Block end labd's streams immediately and the cut poll closes a held relay", async () => {
        await gate.hold();
        try {
          // For each cut, one relay sees labd close. The other waits for
          // the web to close it when the poll can read the same cut.
          const ends: (() => boolean)[] = [];
          const openings: Promise<Response>[] = [];
          for (const who of [grace, bob]) {
            const cookie = await cookieFor(who.handle);
            expect((await fetch(await web.listening + "/live", { headers: { cookie } })).status).toBe(403);
            const role = await callLabd(adminViewer, "POST /api/people/{id}/m-team", { params: { id: String(who.account) } });
            expect(role.ok).toBe(true);
            const ended = await follow(cookie);
            gate.holdEnd(true);
            ends.push(await follow(cookie));
            gate.holdEnd(false);
            openings.push((await opening(cookie)).response);
            await asAdmin(who === grace ? "end-all-access" : "block", who.account);
            await expect.poll(() => [ended(), gate.streams()], { timeout: 2000 }).toEqual([true, 0]);
          }
          expect(gate.relays()).toBe(4);
          gate.release();
          await expect.poll(() => ends.every((done) => done()) && gate.relays() === 0, { timeout: 35_000 }).toBe(true);
          for (const response of openings) expect((await response).status).toBe(503);
        } finally {
          gate.holdEnd(false);
          gate.release();
        }
      });

      test("a build reaches the Admin's relay unchanged and the browser can leave", async () => {
        const cookie = await cookieFor(admin.handle);
        const stop = new AbortController();
        const response = await fetch(await web.listening + "/live", {
          headers: { cookie }, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(5000)]),
        });
        try {
          const next = frames(response.body!);
          expect(await next()).toBe(": maclab stream\n\n");
          const id = await labd.queueBuild();
          const frame = await next();
          expect(frame).toMatch(/^event: build\ndata: /);
          expect(JSON.parse(frame.split("data: ")[1]).id).toBe(id);
        } finally {
          stop.abort();
        }
        await expect.poll(() => [gate.streams(), gate.relays()]).toEqual([0, 0]);
      });

      test("a cross-site GET with a cookie never opens a stream", async () => {
        const cookie = await cookieFor(admin.handle);
        const before = gate.attempts();
        const response = await fetch(await web.listening + "/live", {
          headers: { cookie, "Sec-Fetch-Site": "cross-site", origin: docs },
        });
        await response.body?.cancel();
        expect(response.status).toBe(403);
        expect(gate.attempts()).toBe(before);
      });

      test("stopping with a stream open drains promptly", async () => {
        const ended = await follow(await cookieFor(admin.handle));
        const start = performance.now();
        const code = await web.stop();
        const elapsed = performance.now() - start;
        web = restart();
        await web.listening;
        expect(code).toBe(0);
        expect(elapsed).toBeLessThan(3000);
        await expect.poll(() => [ended(), gate.streams(), gate.relays()]).toEqual([true, 0, 0]);
      });

      test("a hundred idle streams", { timeout: 12 * minute }, async () => {
        const cookies = [];
        for (let i = 0; i < 5; i++) cookies.push(await cookieFor(admin.handle));
        await idleStreams(`${await web.listening}/live`, cookies, gate.streams);
      });
      test("losing labd closes the browser's relay", async () => {
        const ended = await follow(await cookieFor(admin.handle));
        labd.crash();
        await expect.poll(() => [ended(), gate.streams(), gate.relays()], { timeout: 2000 }).toEqual([true, 0, 0]);
      });
      return;
    }

    if (!base) test("Docs search and Results filters wait for submission", async t => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await signIn(page, admin);
      await accountButton(page).waitFor();
      const preloads: string[] = [];
      page.on("request", req => {
        const h = req.headers();
        if (h["next-router-prefetch"] || h["next-router-segment-prefetch"] || h.purpose === "prefetch") preloads.push(req.url());
      });
      for (const url of [at("/results"), docs]) {
        await page.goto(url);
        const form = page.locator('form[role="search"]').first();
        await form.waitFor();
        await form.scrollIntoViewIfNeeded();
        await page.waitForTimeout(1200);
        expect(preloads).toEqual([]);
      }
    });

    test("Fleet with 100 links batches live changes and keeps both charts readable", async t => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await signIn(page, admin);
      await accountButton(page).waitFor();
      const read = (name: string) => JSON.parse(readFileSync(join(repo, "web/test/fixtures/fleet", name + ".json"), "utf8"));
      const charts = playedCharts(read("latency"), read("timeline"));
      const needs_hands = Array.from({ length: 100 }, (_, i) => ({ name: "test-mac-" + i, why: "Needs hands" }));
      gate.showFleet(JSON.stringify({ ...read("macs-admin"), ...charts, needs_hands }));
      t.onTestFinished(() => gate.showFleet());
      await page.addInitScript(() => {
        window.EventSource = class extends EventSource {
          constructor(url: string | URL, init?: EventSourceInit) {
            super(url, init);
            window.addEventListener("change-mac", () => this.dispatchEvent(new MessageEvent("device", { data: "{}" })));
          }
        };
      });
      const preloads: string[] = [];
      let refreshes = 0;
      page.on("request", req => {
        const headers = req.headers();
        if (headers["next-router-prefetch"] || headers["next-router-segment-prefetch"] || headers.purpose === "prefetch") preloads.push(req.url());
        else if (headers.rsc && new URL(req.url()).pathname === base + "/fleet") refreshes++;
      });
      await page.setViewportSize({ width: 1440, height: 6000 });
      await page.goto(at("/fleet"));
      await page.getByRole("status", { name: "Live", exact: true }).waitFor();
      // The stream can still hold a hidden copy outside the shell when Live appears.
      const fleet = page.locator("[data-lab-content]").getByRole("main");
      const note = fleet.getByRole("note", { name: "Macs waiting for a person" });
      await oneVisible(note);
      expect(await note.locator("a").evaluateAll(links => links.map(a => a.getAttribute("href"))))
        .toEqual(needs_hands.map(mac => base + "/macs/" + mac.name));
      await page.evaluate(async () => {
        for (let i = 0; i < 20; i++) {
          window.dispatchEvent(new Event("change-mac"));
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        await new Promise(resolve => setTimeout(resolve, 1750));
      });
      expect(preloads).toEqual([]);
      expect(refreshes).toBeGreaterThan(0);
      expect(refreshes).toBeLessThanOrEqual(5);
      const panel = fleet.locator("[aria-labelledby=latency-title]");
      const name = "macbook-pro-14-m3-max-nov-2023";
      const row = panel.getByRole("button", { name: new RegExp(name) });
      await hydrated(row);
      expect(await panel.locator("li").count()).toBe(23);
      // 720 CSS pixels is the 1440-wide window at 200% zoom.
      expect(await panel.locator("svg text").allTextContents()).toEqual(["0", "20", "40", "60", "80 s"]);
      const timeline = fleet.locator("[aria-labelledby=timeline-title]");
      const track = timeline.locator('svg[aria-label="m1-pro"]');
      expect(await track.locator('rect[stroke="var(--status-idle)"]').count()).toBe(1);
      expect(await timeline.locator('svg[aria-label="m4-max"] rect[stroke="var(--status-idle)"]').count()).toBe(2);
      const intervals = track.locator('rect[tabindex="0"]');
      expect(await intervals.count()).toBe(5);
      await intervals.first().press("Tab");
      expect(await intervals.nth(1).evaluate(el => {
        const ring = getComputedStyle(el);
        return el.matches(":focus-visible") && ring.stroke !== "none" && parseFloat(ring.strokeWidth) >= 2;
      })).toBe(true);
      await timeline.locator("p.font-mono").filter({ hasText: "m1-pro: Busy from Dec 18, 22:42 to Dec 19, 01:12" }).waitFor();
      const axisFits = (showChart: boolean) => timeline.evaluate(async (el, showChart) => {
        if (showChart) {
          [...el.querySelectorAll("button")].find(button => button.textContent === "Chart")!.click();
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        }
        const svg = el.querySelector("div[aria-hidden=true] svg")!;
        const bounds = svg.getBoundingClientRect();
        const labels = [...svg.querySelectorAll("text")].map(label => label.getBoundingClientRect());
        const lines = el.querySelectorAll("li:first-child line");
        const groups = [...svg.querySelectorAll("g")];
        return svg.textContent?.includes("now") && groups.length > 0 && groups.length === lines.length &&
          groups.every((group, i) => {
            const x = lines[i].getBoundingClientRect().left;
            return [...group.querySelectorAll("text")].every(label => {
              const box = label.getBoundingClientRect();
              return Math.abs(box.left - x) <= 0.5 || Math.abs(box.left + box.width / 2 - x) <= 0.5;
            });
          }) && labels.every((a, i) => a.left >= bounds.left - 0.5 && a.right <= bounds.right + 0.5 &&
            labels.slice(i + 1).every(b => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
      }, showChart);
      await page.setViewportSize({ width: 1023, height: 900 });
      await timeline.locator("svg text").filter({ hasText: "12:00" }).waitFor();
      const table = await hydrated(timeline.getByRole("button", { name: "Table" }));
      await table.click();
      await timeline.locator("table").waitFor();
      await page.setViewportSize({ width: 320, height: 900 });
      expect(await axisFits(true)).toBe(true);
      for (const width of [1473, 1440, 720, 375, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await row.focus();
        await panel.locator("p.font-mono").filter({ hasText: "slowest 493 s" }).waitFor();
        expect(await panel.textContent()).not.toMatch(/\d+\.\d+ s/);
        expect(await row.evaluate(el => {
          const track = el.querySelector("svg")!;
          const arrow = track.nextElementSibling!;
          const range = document.createRange();
          range.selectNodeContents(arrow);
          const label = range.getBoundingClientRect();
          return arrow.textContent === "493 s →" && label.left > track.getBoundingClientRect().right &&
            label.right <= arrow.nextElementSibling!.getBoundingClientRect().left;
        })).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await axisFits(false)).toBe(true);
        for (const id of ["latency", "timeline"]) {
          const label = fleet.locator(`[aria-labelledby=${id}-title] li`).getByText(name, { exact: true });
          const box = await label.first().boundingBox();
          expect(box!.height).toBeLessThanOrEqual(18);
          const track = await label.first().locator("..").locator("svg").first().boundingBox();
          if (width === 320) expect(track!.y).toBeGreaterThanOrEqual(box!.y + box!.height);
          if (width === 1440) expect(track!.x).toBeGreaterThan(box!.x);
        }
      }
      await press(row);
      await panel.locator(".recharts-line-curve").first().waitFor();
      expect(await panel.locator("dd").count()).toBe(5);
      expect(await panel.locator("dd").last().textContent()).toBe("1500");
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      const ticks = (await panel.locator(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value").allTextContents())
        .map(t => parseInt(t)).sort((a, b) => a - b);
      expect(ticks.length).toBeGreaterThanOrEqual(3);
      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks[0]).toBeGreaterThan(0);
      expect(ticks.at(-1)! - ticks[0]).toBeGreaterThanOrEqual(10);
      expect(ticks.every((t, i) => t === ticks[0] + i * (ticks[1] - ticks[0]))).toBe(true);

      const history = charts.latency;
      const changed = history.macs.map(m => m.name !== name ? m : { ...m, samples: [
        { job: "new", seconds: 42, time: new Date(Date.parse(history.to) - 1000).toISOString() }, ...m.samples,
      ] });
      const update = async (macs: typeof history.macs) => {
        gate.showFleet(JSON.stringify({ ...read("macs-admin"), ...charts, latency: { ...history, macs }, needs_hands }));
        await page.evaluate(() => window.dispatchEvent(new Event("change-mac")));
      };
      await update(changed);
      await oneVisible(panel.locator("dd").filter({ hasText: /^1501$/ }));
      expect(await panel.locator("dd").nth(2).textContent()).toContain("42 s");
      await update(changed.filter(m => m.name !== name));
      await oneVisible(panel.getByRole("list", { name: "Boot latency by Mac" }));
      expect(await panel.locator("li").count()).toBe(22);
      expect(await panel.locator("h2").evaluate(el => el === document.activeElement)).toBe(true);
      await update(history.macs);
      await press(row);
      await press(panel.getByRole("button", { name: /Every Mac/ }));
      expect(await row.evaluate(el => el === document.activeElement)).toBe(true);
      await click(panel.getByRole("button", { name: "Table" }));
      await click(panel.getByRole("button", { name }));
      expect(await panel.locator("tbody tr").count()).toBe(50);
      await click(panel.getByRole("button", { name: /more boots/ }));
      expect(await panel.locator("tbody tr").count()).toBe(100);
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    });

    if (!base) for (const person of [admin, maintainer, team, volunteer]) test("Fleet follows a Mac, reconnects and refreshes for " + person.handle, async t => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await signIn(page, person);
      await accountButton(page).waitFor();
      await page.clock.install();
      await page.goto(at("/fleet"));
      const live = page.getByRole("status", { name: "Live", exact: true });
      await live.waitFor();
      await oneVisible(page.locator("#mac-vol-air"));
      const start = await page.evaluate(() => performance.timeOrigin);
      const owner = await signInToLabd(volunteer.account, volunteer.handle, async () => ({
        signedIn: true as const, account: volunteer.account, session: "fleet-owner", sessionBegan: new Date(),
      }));
      if (!owner.ok) throw Error("Volunteer refused");
      const params = { name: "vol-air" };
      const before = gate.fleetReads();
      try {
        expect((await callLabd(owner.session, "POST /api/my-macs/{name}/pause", { params, body: { confirm: true } })).ok).toBe(true);
        await expect.poll(gate.fleetReads).toBeGreaterThan(before);
        gate.drop();
        await page.getByRole("status", { name: "Reconnecting" }).waitFor({ timeout: 5000 });
      } finally {
        expect((await callLabd(owner.session, "POST /api/my-macs/{name}/resume", { params })).ok).toBe(true);
      }
      const dropped = gate.fleetReads();
      await page.clock.fastForward(2100);
      await live.waitFor({ timeout: 5000 });
      await expect.poll(gate.fleetReads).toBeGreaterThan(dropped);
      const connected = gate.fleetReads();
      await page.clock.fastForward(minute);
      await expect.poll(gate.fleetReads).toBeGreaterThan(connected);
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(start);
    });

    if (!base) for (const person of [volunteer, team, maintainer]) test("Status follows a device and reconnects for " + person.handle, async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await records(labd)("vol-air still enrolled and resumed before Status", "SELECT json_extract(data,'$.site_pause') IS NULL FROM devices WHERE name='vol-air'");
      await page.clock.install();
      await signIn(page, person);
      const main = page.locator("main");
      await expect.poll(() => main.getAttribute("data-live")).toBe("connected");
      const owner = await signInToLabd(volunteer.account, volunteer.handle, async () => ({
        signedIn: true as const, account: volunteer.account, session: "owner-of-vol-air", sessionBegan: new Date(),
      }));
      if (!owner.ok) throw Error("Volunteer refused");
      const params = { name: "vol-air" };
      const before = gate.statuses();
      try {
        const paused = await callLabd(owner.session, "POST /api/my-macs/{name}/pause", { params, body: { confirm: true } });
        expect(paused.ok).toBe(true);
        await expect.poll(gate.statuses).toBeGreaterThan(before);
        gate.drop();
        await expect.poll(() => main.getAttribute("data-live")).toBe("reconnecting");
      } finally {
        expect((await callLabd(owner.session, "POST /api/my-macs/{name}/resume", { params })).ok).toBe(true);
      }
      const dropped = gate.statuses();
      await expect.poll(() => main.getAttribute("data-live"), { timeout: 15_000 }).toBe("connected");
      await expect.poll(gate.statuses).toBeGreaterThan(dropped);
      const connected = gate.statuses();
      await page.clock.fastForward(60_000);
      await expect.poll(gate.statuses).toBeGreaterThan(connected);
    });

    test("Status follows builds and catches up on reconnect without a navigation", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      try {
        await page.clock.install();
        await signIn(page, admin);
        const main = page.locator("main");
        await expect.poll(() => main.getAttribute("data-live")).toBe("connected");
        await page.evaluate(() => Object.assign(window, { sameDocument: true }));
        const before = gate.statuses();
        const held = Promise.withResolvers<void>();
        gate.delayStatus(held.promise);
        try {
          await labd.queueBuild();
          await expect.poll(gate.statuses).toBe(before + 1);
          await labd.queueBuild();
          // Keep the first refetch in flight past the second event's debounce.
          await page.waitForTimeout(350);
        } finally {
          gate.delayStatus();
          held.resolve();
        }
        await expect.poll(gate.statuses).toBe(before + 2);
        gate.drop();
        await expect.poll(() => main.getAttribute("data-live")).toBe("reconnecting");
        await labd.queueBuild();
        await expect.poll(() => main.getAttribute("data-live"), { timeout: 15_000 }).toBe("connected");
        await expect.poll(gate.statuses).toBe(before + 3);
        expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);
        expect(new URL(page.url()).search).toBe("?from=header");
        expect(gate.streams()).toBe(1);
        await page.clock.fastForward(60_000);
        await expect.poll(gate.statuses).toBe(before + 4);
      } finally {
        await page.close();
      }
      await expect.poll(gate.streams).toBe(0);
    });

    test("the shell works from the keyboard, including on a phone", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await signIn(page, admin);
        const bar = page.locator("header");
        await bar.getByRole("status", { name: "Live", exact: true }).waitFor({ state: "attached" });
        await page.evaluate(axe.source);
        const check = async () => {
          const failures = await page.evaluate(async () =>
            (await (window as unknown as { axe: typeof axe }).axe.run("header")).violations.map((v) => v.id));
          expect(failures).toEqual([]);
        };
        await check();
        const profile = await hydrated(accountButton(page));
        await profile.focus();
        await page.keyboard.press("Enter");
        await bar.getByText("Sign out").waitFor();
        await check();
        await page.keyboard.press("Escape");
        expect(await profile.evaluate((el) => el === document.activeElement)).toBe(true);
        await searchShortcut(page, "Meta+k", page.locator("dialog[open]"));
        await page.getByRole("searchbox").fill("People");
        await page.getByRole("dialog").getByRole("link", { name: "People", exact: true }).waitFor();
        await check();
        await page.keyboard.press("Escape");
        expect(await profile.evaluate((el) => el === document.activeElement)).toBe(true);
        await page.setViewportSize({ width: 360, height: 760 });
        await press(bar.getByRole("button", { name: "Sections" }));
        await page.getByRole("dialog").getByText("Fleet").waitFor();
        await check();
        expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      } finally {
        await page.close();
      }
    });

    if (base) {
      test("a first sign-in returns to the refusal until the person joins the M team", async (t) => {
        if (!browser) t.skip();
        const page = await newBrowser();
        await signIn(page, grace);
        expect(new URL(page.url()).search).toBe("?from=header");
        expect(await page.locator("body").innerText()).toContain("M team");
        const [session] = sessionsOf(grace.account);
        expect(await labdTakes(grace.account, session)).toBe(true);
        expect((await page.context().cookies()).filter(c => c.name.includes("session_token"))).toMatchObject([
          { name: "lab-next.session_token", domain: "lab.localhost", path: "/", httpOnly: true, sameSite: "Lax" },
        ]);
        const role = await callLabd(adminViewer, "POST /api/people/{id}/m-team", { params: { id: String(grace.account) } });
        expect(role.ok).toBe(true);
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.reload();
        await oneVisible(accountButton(page));
        expect(await accountButton(page, /^Account for @grace · M team member · /).count()).toBe(1);
        expect(await header(page)).toContain("Fleet");
        expect((await page.request.get(at("/people"))).status()).toBe(404);
        expect((await page.request.get(at("/relay/api/devices"))).status()).toBe(200);
        expect((await page.request.get(at("/relay/api/people"))).status()).toBe(404);
        const docsMiss = await page.goto(at("/docs/%73earch"));
        expect(docsMiss?.status()).toBe(404);
        await readyMain(page);
        expect(await page.locator("main a").first().getAttribute("href")).toBe("/next/docs");
        await page.goto(at("/status"));
        await click(accountButton(page));
        await page.getByRole("button", { name: "Sign out" }).click();
        await oneVisible(page.getByRole("button", { name: "Sign in with GitHub" }));
        expect(sessionsOf(grace.account)).toEqual([]);
        expect(await labdTakes(grace.account, session)).toBe(false);
      });
      return;
    }

    test("a signed-out Status sees the lab go Dark within a minute without a stream", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      try {
        const attempts = gate.attempts();
        await page.clock.install();
        await page.goto(at("/status"));
        await page.locator("main[data-live=refresh-only]").waitFor();
        await page.waitForLoadState("networkidle");
        expect(gate.streams()).toBe(0);
        const before = gate.statuses();
        gate.dark(true);
        await page.clock.fastForward(60_000);
        await expect.poll(gate.statuses).toBe(before + 1);
        await page.getByText("Omarchy Mac Lab cannot be reached right now").waitFor();
        expect(gate.attempts()).toBe(attempts);
      } finally {
        gate.dark(false);
        await page.close();
      }
    });

    test("a first sign-in returns to the page it came from, with no role; signing out ends the session", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      const attempts = gate.attempts();
      // The header stays as the browser moves between pages; its link
      // follows the page.
      await page.goto(at("/status?from=header"));
      const link = await hydrated(signInLink(page));
      expect(await link.getAttribute("href")).toBe(`${base}/sign-in?return=${encodeURIComponent("/status?from=header")}`);
      // Marked, so that a page loaded anew would show.
      await page.evaluate(() => Object.assign(window, { sameDocument: true }));
      const home = await hydrated(page.locator("header").getByRole("link", { name: "Omarchy Mac Lab" }));
      await home.click();
      await page.waitForURL((url) => url.pathname === (base || "/"));
      await expect.poll(() => link.getAttribute("href")).toBe(`${base}/sign-in?return=${encodeURIComponent("/")}`);
      expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);

      await page.clock.install();
      await signIn(page, grace);
      expect(await header(page)).toContain("Ask a Maintainer");
      expect(await header(page)).not.toContain("Fleet");
      expect((await page.request.get(at("/fleet"))).status()).toBe(404);
      await page.waitForLoadState("networkidle");
      const before = gate.statuses();
      await page.clock.fastForward(60_000);
      await expect.poll(gate.statuses).toBe(before + 1);
      const back = new URL(page.url());
      expect(`${back.pathname}${back.search}`).toBe(`${base}/status?from=header`);
      expect(await accountButton(page, /^Account for @grace · Signed in, no role · /).count()).toBe(1);

      await page.locator("main[data-live=refresh-only]").waitFor();
      expect(gate.attempts()).toBe(attempts);
      const cookies = await page.context().cookies();
      const name = base === "/next" ? "lab-next.session_token" : "lab.session_token";
      const cookie = cookies.find((c) => c.name === name);
      // Host-only on the Lab address, kept from script, sent within the site.
      expect(cookie).toMatchObject({ domain: "lab.localhost", path: "/", httpOnly: true, sameSite: "Lax" });
      expect(cookies.filter((c) => c.name.includes("session_token"))).toHaveLength(1);

      const [session] = sessionsOf(grace.account);
      expect(await labdTakes(grace.account, session)).toBe(true);
      await click(accountButton(page));
      await page.getByRole("button", { name: "Sign out" }).click();
      await page.waitForLoadState("load");
      await oneVisible(page.locator("header").getByRole("link", { name: "Sign in", exact: true }));
      expect(await header(page)).toMatch(/Sign in/);
      expect(await accountButton(page).count()).toBe(0);
      expect(sessionsOf(grace.account)).toEqual([]);
      // labd was told first: no pass that names the session is taken.
      expect(await labdTakes(grace.account, session)).toBe(false);
    });

    test("the store holds no e-mail address, GitHub token, browser name or address; a GitHub account whose address is private signs in", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await signIn(page, hedy);
      expect(await accountButton(page, /^Account for @hedy · Signed in, no role · /).count()).toBe(1);
      const mine = await newBrowser();
      await signIn(mine, grace);

      expect(userOf(hedy.account)).toMatchObject({ name: "hedy", email: "1004@github.invalid", image: null });
      expect(userOf(grace.account)).toMatchObject({ name: "grace", email: "1002@github.invalid", image: null });
      const all = JSON.stringify(["user", "account", "session", "verification"].map(rows));
      for (const never of ["mail.example", "gho_", "Mozilla", "Chrome", "198.51.100.", "127.0.0.1", "avatars.example", "Full Name"]) {
        expect(all, never).not.toContain(never);
      }
      for (const s of rows("session")) {
        expect(s.ipAddress ?? null).toBeNull();
        expect(s.userAgent ?? null).toBeNull();
      }
      for (const a of rows("account")) expect([a.accessToken, a.refreshToken, a.idToken, a.scope].filter((v) => v != null)).toEqual([]);
    });

    test("a session token copied from the store, sent as the cookie, signs nobody in", async (t) => {
      if (!browser) t.skip();
      const mine = await newBrowser();
      await signIn(mine, grace);
      const [session] = sessionsOf(grace.account);
      const fromStore = String(session.token);
      for (const value of [fromStore, signed(fromStore, secret)]) {
        const page = await newBrowser();
        await page.context().addCookies([{ name: "lab.session_token", value, url: lab, httpOnly: true, sameSite: "Lax" }]);
        await page.goto(at("/status"));
        expect(await header(page)).toMatch(/Sign in/);
        expect(await header(page)).not.toMatch(/@grace/);
        expect(await accountButton(page).count()).toBe(0);
      }
    });

    test("the Docs address never sees the cookie", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await signIn(page, grace);
      const sent = async (url: string) => {
        const answer = await page.goto(url);
        return { cookie: (await answer!.request().allHeaders()).cookie ?? "", answer: answer! };
      };
      // The Lab address's page is sent it.
      expect((await sent(at("/status"))).cookie).toMatch(/lab\.session_token=/);
      const { cookie, answer } = await sent(docs);
      // The web answered as the Docs address: the docs pages, at its root.
      expect(answer.status()).toBe(200);
      expect(await page.title()).toMatch(/docs/i);
      expect(cookie).not.toContain("session_token");
      expect(await answer.headerValue("set-cookie")).toBeNull();
    });

    test("a return address on another host is refused", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await page.goto(at(`/sign-in?return=${encodeURIComponent("https://evil.example/")}`));
      await oneVisible(page.locator('form:has(input[name="return"])'));
      expect(await page.locator('input[name="return"]').inputValue()).toBe("/");
      const answer = await page.request.post(at("/auth/sign-in/social"), {
        form: { return: "https://evil.example/" },
        headers: { Origin: lab },
        maxRedirects: 0,
      });
      expect(answer.status()).toBe(400);
      expect(await answer.text()).toMatch(/returns only to a page of the Lab address/);
    });

    test("a Blocked account sees labd's sentence and gets no session", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await signIn(page, bob);
      expect(await accountButton(page, /^Account for @bob · /).count()).toBe(1);
      await asAdmin("block", bob.account);
      // The next request signs the browser out.
      await page.goto(at("/status"));
      expect(await header(page)).not.toMatch(/@bob/);
      expect(await accountButton(page).count()).toBe(0);
      expect(await header(page)).not.toMatch(/Sign out/);
      expect(await header(page)).toMatch(/Sign in/);

      const had = sessionsOf(bob.account).map((s) => s.id);
      const again = await newBrowser();
      await signIn(again, bob);
      expect(new URL(again.url()).pathname).toBe(`${base}/sign-in`);
      // labd's sentence, word for word (internal/reports/signin.go).
      await expect
        .poll(() => again.getByRole("alert").filter({ hasText: "blocked" }).innerText())
        .toBe("This GitHub account is blocked from Omarchy Mac Lab.");
      expect(sessionsOf(bob.account).filter((s) => !had.includes(s.id))).toEqual([]);
      expect((await again.context().cookies()).filter((c) => c.name.includes("session_token"))).toEqual([]);
    });

    test("End all access and Forgotten: at the next request, within a minute in the store, and a new person after", async (t) => {
      if (!browser) t.skip();
      // grace in two browsers; hedy in one.
      const one = await newBrowser();
      await signIn(one, grace);
      const two = await newBrowser();
      await signIn(two, grace);
      const hedys = await newBrowser();
      await signIn(hedys, hedy);
      const oldHedy = userOf(hedy.account);
      expect(oldHedy).toBeDefined();
      expect(sessionsOf(grace.account).length).toBeGreaterThanOrEqual(2);

      const ended = Date.now();
      await asAdmin("end-all-access", grace.account);
      // At the next request: the browser is signed out.
      await one.goto(at("/status"));
      expect(await header(one)).not.toMatch(/@grace/);
      expect(await accountButton(one).count()).toBe(0);
      // Within a minute the poll has deleted the session of the browser that
      // made no request. That poll has just run: the next is 30 s away.
      await vi.waitFor(() => expect(sessionsOf(grace.account)).toEqual([]), { timeout: minute, interval: 250 });
      expect(Date.now() - ended).toBeLessThan(minute);
      // The other browser, moving to another page without loading one anew,
      // sees the header signed out.
      expect(await accountButton(two, /^Account for @grace · /).count()).toBe(1);
      await two.evaluate(() => Object.assign(window, { sameDocument: true }));
      const home = await hydrated(two.locator("header").getByRole("link", { name: "Omarchy Mac Lab" }));
      await home.click();
      await two.waitForURL((url) => url.pathname === (base || "/"));
      await expect.poll(() => header(two)).toMatch(/Sign in/);
      expect(await header(two)).not.toMatch(/@grace|Sign out/);
      expect(await accountButton(two).count()).toBe(0);
      expect(await two.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);

      // Forgotten, and signing in again with the web's polls held: the
      // sign-in brings the cut, and the old account is erased before the new
      // one is made.
      let back: Page;
      try {
        await gate.hold();
        await asAdmin("forget", hedy.account);
        back = await newBrowser();
        await signIn(back, hedy, undefined, () => expect(userOf(hedy.account)?.id).toBe(oldHedy?.id));
      } finally {
        gate.release();
      }
      expect(await accountButton(back, /^Account for @hedy · Signed in, no role · /).count()).toBe(1);
      const newHedy = userOf(hedy.account);
      expect(newHedy?.id).not.toBe(oldHedy?.id);
      expect(rows("user").filter((u) => u.id === oldHedy?.id)).toEqual([]);

      // Forgotten, with the poll first: the account is gone from the store
      // within a minute. That poll came after hedy's sign-in, and her new
      // account and session survive it.
      const forgotten = Date.now();
      const oldGrace = userOf(grace.account);
      expect(oldGrace).toBeDefined();
      await asAdmin("forget", grace.account);
      await vi.waitFor(() => expect(userOf(grace.account)).toBeUndefined(), { timeout: minute, interval: 250 });
      expect(Date.now() - forgotten).toBeLessThan(minute);
      expect(rows("user").filter((u) => u.id === oldGrace?.id)).toEqual([]);
      expect(userOf(hedy.account)?.id).toBe(newHedy?.id);
      expect(sessionsOf(hedy.account)).toHaveLength(1);
      await back.goto(at("/status"));
      await oneVisible(accountButton(back));
      expect(await accountButton(back, /^Account for @hedy · /).count()).toBe(1);

      // Signing in again makes a new person, and the poll after the sign-in
      // (the one that ends hedy's access) leaves the new account and session.
      const after = await newBrowser();
      await signIn(after, grace);
      expect(await accountButton(after, /^Account for @grace · Signed in, no role · /).count()).toBe(1);
      const newGrace = userOf(grace.account);
      expect(newGrace?.id).not.toBe(oldGrace?.id);
      await asAdmin("end-all-access", hedy.account);
      await vi.waitFor(() => expect(sessionsOf(hedy.account)).toEqual([]), { timeout: minute, interval: 250 });
      expect(userOf(grace.account)?.id).toBe(newGrace?.id);
      expect(sessionsOf(grace.account)).toHaveLength(1);
      await after.goto(at("/status"));
      await oneVisible(accountButton(after));
      expect(await accountButton(after, /^Account for @grace · /).count()).toBe(1);
    });

    test("People and personal pages follow labd through role changes and session ends", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await records(labd)("Admin published j-test before the Volunteer leaves", publishedJob);
      const check = async (path: string, status = 200, viewer = page) => {
        const response = await viewer.goto(at(path));
        expect(response?.status(), path).toBe(status);
        await readyMain(viewer);
        await viewer.evaluate(axe.source);
        await accessible(viewer, path);
      };
      await signIn(page, linus);
      const [first] = sessionsOf(linus.account);
      const other = await newBrowser();
      await signIn(other, linus);
      const second = sessionsOf(linus.account).find(s => s.id !== first.id)!;
      const params = { id: String(linus.account) };
      for (const role of ["no role", "M team", "Maintainer", "Admin"]) {
        if (role === "M team") expect((await callLabd(adminViewer, "POST /api/people/{id}/m-team", { params })).ok).toBe(true);
        if (role === "Maintainer") expect((await callLabd(adminViewer, "POST /api/people/{id}/maintainer", { params })).ok).toBe(true);
        if (role === "Admin") {
          const owner = await newBrowser();
          await signIn(owner, admin);
          await owner.goto(at("/people?open=" + params.id));
          await oneVisible(owner.getByRole("button", { name: "Remove Maintainer" }));
          continue;
        }
        await check("/people", role === "Maintainer" ? 200 : 404);
        await check("/my-macs", role === "no role" ? 404 : 200);
        if (role !== "no role") expect(page.url()).toBe(at("/fleet?show=mine"));
      }
      const lender = await newBrowser();
      await signIn(lender, volunteer);
      await check("/my-macs", 200, lender);
      await finishLending(lender, at, labd);
      await check("/people?open=424242", 404);
      await check("/me");
      const otherSession = await hydrated(page.locator("#sessions li").filter({ hasText: "Another browser" }).getByRole("button"));
      await otherSession.click();
      await page.getByRole("button", { name: "Sign out of that browser" }).click();
      await expect.poll(() => labdTakes(linus.account, second)).toBe(false);
      expect(await labdTakes(linus.account, first)).toBe(true);
      const everywhere = await hydrated(page.getByRole("button", { name: "Sign out everywhere", exact: true }));
      await everywhere.click();
      await page.getByRole("button", { name: /^Sign out everywhere:/ }).click();
      await expect.poll(() => labdTakes(linus.account, first)).toBe(false);
    });

    test("Approve a Mac sign-in and follow a running job without a navigation", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await page.setViewportSize(phone);
      await page.addInitScript({ path: join(repo, "web/node_modules/axe-core/axe.min.js") });
      await signIn(page, admin);
      const ticket = await labd.macSignIn();
      await page.goto(at(ticket.path));
      const approve = await hydrated(page.getByRole("button", { name: "Approve", exact: true }));
      await accessible(page, "Approve Mac sign-in");
      await fits(page, "Approve Mac sign-in");
      await Promise.all([approve.click(), ticket.answer()]);
      await records(labd)("Approve Mac sign-in", async () => await ticket.state() === "done");
      await page.getByText("Signed in", { exact: true }).first().waitFor();
      await labd.checkIn();
      const job = await callLabd(adminViewer, "POST /api/jobs", { body: { device: "study-pro", holder: admin.handle } });
      if (!job.ok) throw Error("labd refused the simulated Mac's job");
      const id = job.data.id;
      await records(labd)("the simulated Mac started staging", "SELECT state='staging' FROM jobs WHERE id=?", id);
      await page.goto(at("/jobs/" + id));
      await readyMain(page);
      await page.getByRole("status", { name: "Live", exact: true }).waitFor();
      await page.getByText("staging", { exact: true }).first().waitFor({ timeout: 5000 });
      const start = await page.evaluate(() => performance.timeOrigin);
      await accessible(page, "running job");
      await fits(page, "running job");
      const cancel = await callLabd(adminViewer, "POST /api/jobs/{id}/cancel", { params: { id } });
      expect(cancel.ok).toBe(true);
      await page.getByText("restoring", { exact: true }).first().waitFor({ timeout: 5000 });
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(start);
    });

    test("with the store's file deleted, the web starts with an empty one and sign-in works", async (t) => {
      if (!browser) t.skip();
      await web.stop();
      rmSync(store);
      web = serve(Number(new URL(lab).port), {
        LAB_WEB_URL: lab,
        LAB_WEB_SIGN_IN: "on",
        LAB_WEB_GITHUB_URL: github.url,
        LAB_WEB_SECRETS: dir,
        LAB_WEB_AUTH_DB: store,
        LAB_WEB_LABD_SOCKET: join(dir, "labd-gate.sock"),
        LAB_WEB_PASS_KEY: labd.keyFile,
      });
      await web.listening;
      await vi.waitFor(() => expect(rows("user")).toEqual([]), { timeout: 10_000 });
      const page = await newBrowser();
      await signIn(page, hedy);
      expect(await accountButton(page, /^Account for @hedy · /).count()).toBe(1);
    });
  });
}
