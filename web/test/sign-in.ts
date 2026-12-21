// Sign-in through the web, in a browser: the built web, a real labd built
// from this checkout, and the stand-in for GitHub (tools/fake-github). The
// browser is the machine's Chrome, driven headless with a profile of its own.
//
// The web is served on a loopback port and named http://lab.localhost:PORT
// (LAB_WEB_URL), which the browser sends to that port; the Docs address's
// name is sent to the same port.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import axe from "axe-core";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { callLabd } from "../lib/labd/client";
import { forgetKey, mintPass } from "../lib/labd/pass";
import { signIn as signInToLabd } from "../lib/labd/sessions";
import type { Viewer } from "../lib/labd/viewer";
import { docsHost } from "../lib/docs/address";
import { prepareResults, resultReaders, resultsInBrowser, seed as seedResults } from "./results/browser";
import { checkPerformance, maintainer, noRole, seedPerformance, team, volunteer } from "./perf-browser";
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

function seedPages(data: string, ready: boolean) {
  prepareResults(data, ready);
  seedPerformance(data, ready);
}

test("Results and Performance share a lab before anyone signs in", async () => {
  const labd = await startLabd(seedPages);
  try {
    seedResults(labd);
    for (const path of ["/api/results/reports", "/api/performance?set=bench-1"]) {
      expect((await ask(labd.socket, path)).status, path).toBe(200);
    }
  } finally {
    await labd.stop();
  }
}, 2 * minute);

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
  const server = createHttpServer(async (req, res) => {
    // The poll's ask, not a sign-in's acknowledging of a cut it brought.
    const poll = req.method === "GET" && (req.url ?? "").startsWith("/api/web/cuts");
    if (poll && !open) await new Promise<void>((go) => waiting.push(go));
    if (poll) asking++;
    const on = httpRequest({ socketPath: labdSocket, method: req.method, path: req.url, headers: req.headers }, (answer) => {
      if (poll) asking--;
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    on.on("error", () => {
      if (poll) asking--;
      res.destroy();
    });
    req.pipe(on);
  });
  server.listen(at);
  await new Promise((up) => server.once("listening", up));
  return {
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

export function signingIn(base: string, serve: (port: number, env: Record<string, string>) => Served) {
  describe(`signing in with GitHub, in a browser, at ${base || "the root"}`, { timeout: 3 * minute }, () => {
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
    // labd's Admin, signed in to labd as the web signs a person in.
    let adminViewer: Viewer;

    beforeAll(async () => {
      browser = await chrome();
      if (!browser && !process.env.CI) return;
      if (!browser) throw new Error("no Chrome to drive: CI runs these in one");
      dir = mkdtempSync("/tmp/lab-sign-in-");
      labd = await startLabd(base ? undefined : seedPages);
      github = await startGitHub(dir);
      secret = randomBytes(32).toString("base64");
      writeFileSync(join(dir, "auth-secret"), `${secret}\n`);
      chmodSync(join(dir, "auth-secret"), 0o600);
      store = join(dir, "data", "auth.db");
      gate = await labdGate(labd.socket, join(dir, "labd-gate.sock"));
      const port = await freePort();
      lab = `http://lab.localhost:${port}`;
      docs = `http://${docsHost}:${port}`;
      web = serve(port, {
        LAB_WEB_URL: lab,
        LAB_WEB_SIGN_IN: "on",
        LAB_WEB_GITHUB_URL: github.url,
        LAB_WEB_SECRETS: dir,
        LAB_WEB_AUTH_DB: store,
        LAB_WEB_LABD_SOCKET: join(dir, "labd-gate.sock"),
        LAB_WEB_PASS_KEY: labd.keyFile,
      });
      await web.listening;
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

    afterAll(async () => {
      for (const c of contexts) await c.close().catch(() => {});
      await browser?.close();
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

    // A browser of its own, at an address of its own, as the tunnel names it.
    async function newBrowser(): Promise<Page> {
      const context = await browser!.newContext({ extraHTTPHeaders: { "CF-Connecting-IP": `198.51.100.${++addresses}` } });
      contexts.push(context);
      return context.newPage();
    }

    // Signs in as one of the stand-in's people, from the header's link on
    // the page back.
    // atGitHub runs while the browser is at GitHub, before it comes back.
    async function signIn(page: Page, who: { handle: string }, back = "/status?from=header", atGitHub = () => {}) {
      await page.goto(at(back));
      await page.locator("header").getByRole("link", { name: "Sign in", exact: true }).click();
      await page.getByRole("button", { name: "Sign in with GitHub" }).click();
      const approve = page.getByRole("link", { name: `Sign in as @${who.handle}` });
      await approve.waitFor();
      atGitHub();
      await approve.click();
      await page.waitForLoadState("load");
    }

    const header = (page: Page) => page.locator("header").innerText();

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

    if (!base) test("Results as every viewer, including report actions and Publish", async (t) => {
      if (!browser) t.skip();
      await resultsInBrowser(labd, at, newBrowser, signIn);
    });
    if (!base) {
      for (const [role, person] of [
        ["Signed out", null], ["Signed in, no role", noRole], ["External volunteer", volunteer],
        ["M team member", team], ["Maintainer", maintainer], ["Admin", admin],
      ] as const) {
        test(`Performance and Releases as ${role}`, async (t) => {
          if (!browser) t.skip();
          const page = await newBrowser();
          if (person) {
            await signIn(page, person);
            expect(await header(page)).toContain(role);
          }
          await checkPerformance(page, at, role);
          await page.context().close();
        });
      }
    }

    test("a first sign-in returns to the page it came from, with no role; signing out ends the session", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      // The header stays as the browser moves between pages; its link
      // follows the page.
      await page.goto(at("/status?from=header"));
      const link = page.locator("header").getByRole("link", { name: "Sign in", exact: true });
      expect(await link.getAttribute("href")).toBe(`${base}/sign-in?return=${encodeURIComponent("/status?from=header")}`);
      // Marked, so that a page loaded anew would show.
      await page.evaluate(() => Object.assign(window, { sameDocument: true }));
      await page.locator("header").getByRole("link", { name: "Omarchy Mac Lab" }).click();
      await page.waitForURL((url) => url.pathname === (base || "/"));
      await expect.poll(() => link.getAttribute("href")).toBe(`${base}/sign-in?return=${encodeURIComponent("/")}`);
      expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);

      await signIn(page, grace);
      const back = new URL(page.url());
      expect(`${back.pathname}${back.search}`).toBe(`${base}/status?from=header`);
      expect(await header(page)).toMatch(/@grace · Signed in, no role/);

      const cookies = await page.context().cookies();
      const name = base === "/next" ? "lab-next.session_token" : "lab.session_token";
      const cookie = cookies.find((c) => c.name === name);
      // Host-only on the Lab address, kept from script, sent within the site.
      expect(cookie).toMatchObject({ domain: "lab.localhost", path: "/", httpOnly: true, sameSite: "Lax" });
      expect(cookies.filter((c) => c.name.includes("session_token"))).toHaveLength(1);

      const [session] = sessionsOf(grace.account);
      expect(await labdTakes(grace.account, session)).toBe(true);
      await page.getByRole("button", { name: "Sign out" }).click();
      await page.waitForLoadState("load");
      expect(await header(page)).toMatch(/Sign in/);
      expect(sessionsOf(grace.account)).toEqual([]);
      // labd was told first: no pass that names the session is taken.
      expect(await labdTakes(grace.account, session)).toBe(false);
    });

    if (base === "/next") return;

    test("the store holds no e-mail address, GitHub token, browser name or address; a GitHub account whose address is private signs in", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      await signIn(page, hedy);
      expect(await header(page)).toMatch(/@hedy · Signed in, no role/);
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
      expect(await header(page)).toMatch(/@bob/);
      await asAdmin("block", bob.account);
      // The next request signs the browser out.
      await page.goto(at("/status"));
      expect(await header(page)).not.toMatch(/@bob/);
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
      // Within a minute the poll has deleted the session of the browser that
      // made no request. That poll has just run: the next is 30 s away.
      await vi.waitFor(() => expect(sessionsOf(grace.account)).toEqual([]), { timeout: minute, interval: 250 });
      expect(Date.now() - ended).toBeLessThan(minute);
      // The other browser, moving to another page without loading one anew,
      // sees the header signed out.
      expect(await header(two)).toMatch(/@grace/);
      await two.evaluate(() => Object.assign(window, { sameDocument: true }));
      await two.locator("header").getByRole("link", { name: "Omarchy Mac Lab" }).click();
      await two.waitForURL((url) => url.pathname === (base || "/"));
      await expect.poll(() => header(two)).toMatch(/Sign in/);
      expect(await header(two)).not.toMatch(/@grace|Sign out/);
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
      expect(await header(back)).toMatch(/@hedy · Signed in, no role/);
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
      expect(await header(back)).toMatch(/@hedy/);

      // Signing in again makes a new person, and the poll after the sign-in
      // (the one that ends hedy's access) leaves the new account and session.
      const after = await newBrowser();
      await signIn(after, grace);
      expect(await header(after)).toMatch(/@grace · Signed in, no role/);
      const newGrace = userOf(grace.account);
      expect(newGrace?.id).not.toBe(oldGrace?.id);
      await asAdmin("end-all-access", hedy.account);
      await vi.waitFor(() => expect(sessionsOf(hedy.account)).toEqual([]), { timeout: minute, interval: 250 });
      expect(userOf(grace.account)?.id).toBe(newGrace?.id);
      expect(sessionsOf(grace.account)).toHaveLength(1);
      await after.goto(at("/status"));
      expect(await header(after)).toMatch(/@grace/);
    });

    test("People and personal pages follow labd through role changes and session ends", async (t) => {
      if (!browser) t.skip();
      const page = await newBrowser();
      const check = async (path: string, status = 200) => {
        const response = await page.goto(at(path));
        expect(response?.status(), path).toBe(status);
        await page.locator("main h1").first().waitFor();
        await page.evaluate(axe.source);
        const errors = await page.evaluate(async () => {
          const result = await (window as unknown as { axe: typeof axe }).axe.run(document);
          return result.violations.map(v => [v.id, v.nodes.map(n => n.target)]);
        });
        expect(errors, path).toEqual([]);
      };
      await check("/terms");
      await check("/lend");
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
          await owner.getByRole("button", { name: "Remove Maintainer" }).waitFor();
          continue;
        }
        await check("/people", role === "Maintainer" ? 200 : 404);
        for (const path of ["/me", "/my-macs", "/lend", "/lend/confirm", "/sign-in/mac/expired"]) await check(path);
      }
      await check("/people?open=424242", 404);
      await check("/me");
      await page.locator("#sessions li").filter({ hasText: "Another browser" }).getByRole("button").click();
      await page.getByRole("button", { name: "Sign out of that browser" }).click();
      await expect.poll(() => labdTakes(linus.account, second)).toBe(false);
      expect(await labdTakes(linus.account, first)).toBe(true);
      await page.getByRole("button", { name: "Sign out everywhere", exact: true }).click();
      await page.getByRole("button", { name: /^Sign out everywhere:/ }).click();
      await expect.poll(() => labdTakes(linus.account, first)).toBe(false);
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
      expect(await header(page)).toMatch(/@hedy/);
    });
  });
}
