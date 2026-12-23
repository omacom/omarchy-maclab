// The built app, asked over the Unix socket its own server listens on: what a
// browser would get, and nothing of how the pages are made. Each group makes
// its own build in .next, the root one last, so that the tests leave behind
// what `pnpm build` makes.

import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { type IncomingHttpHeaders, request } from "node:http";
import { type AddressInfo, connect, createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as after } from "node:timers/promises";
import axe from "axe-core";
import { JSDOM } from "jsdom";
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from "vitest";
import { type Labd, startLabd } from "./labd";
import { refusedStyles } from "./served-styles";
import { signingIn } from "./sign-in";

const web = join(import.meta.dirname, "..");
const minute = 60_000;

// A folder for a test's sockets, with a short path: a socket's path holds
// about a hundred bytes, and TMPDIR can be longer than that.
const socketDir = () => mkdtempSync("/tmp/lab-web-");

// What a child of the tests runs with: this environment, without the NODE_ENV
// vitest sets, without a base path of whoever runs the tests, without the
// NODE_PATH pnpm runs its commands with: under it a module is found that the
// mini, which has none, would not find; and without LAB_WEB_FIXTURES, which
// the mini never sets, nor the viewer and state fixtures play.
function environment(extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
  delete env.NODE_ENV;
  delete env.LAB_WEB_BASE_PATH;
  delete env.LAB_WEB_SIGN_IN;
  delete env.LAB_WEB_FIXTURE_VIEWER;
  delete env.LAB_WEB_FIXTURE_STATE;
  delete env.NODE_PATH;
  delete env.LAB_WEB_FIXTURES;
  delete env.LAB_WEB_FIXTURE_VIEWER;
  delete env.LAB_WEB_FIXTURE_STATE;
  return { ...env, ...extra } as NodeJS.ProcessEnv;
}

type Running = {
  // Where the server says it listens; rejects with what it said if it ends first.
  listening: Promise<string>;
  // The status the server ended with.
  ended: Promise<number | null>;
  said: () => string;
  stop: (signal?: NodeJS.Signals) => Promise<number | null>;
};

function run(args: string[], extra: Record<string, string> = {}, cwd = web): Running {
  const child: ChildProcess = spawn(process.execPath, args, {
    cwd,
    env: environment(extra),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  const ended = new Promise<number | null>((resolve) => child.on("close", resolve));
  const listening = new Promise<string>((resolve, reject) => {
    const hear = (data: Buffer) => {
      said += data;
      const at = /listening on (\S+)/.exec(said);
      if (at) resolve(at[1]);
    };
    child.stdout?.on("data", hear);
    child.stderr?.on("data", hear);
    void ended.then((status) => reject(new Error(`ended with status ${status}:\n${said}`)));
  });
  listening.catch(() => {});
  return {
    listening,
    ended,
    said: () => said,
    stop: (signal = "SIGTERM") => {
      child.kill(signal);
      return ended;
    },
  };
}

async function build(basePath: string) {
  const next = run(
    [join("node_modules", "next", "dist", "bin", "next"), "build"],
    basePath ? { LAB_WEB_BASE_PATH: basePath } : {},
  );
  if ((await next.ended) !== 0) throw new Error(`next build failed:\n${next.said()}`);
}

const serve = (...args: string[]) => run(["server.mjs", ...args]);

// A server one test starts for itself, ended when the test is, however it went.
function forTest(server: Running) {
  onTestFinished(async () => {
    await server.stop("SIGKILL");
  });
  return server;
}

const serveForTest = (...args: string[]) => forTest(serve(...args));

// How a server on the socket at `at` ends that is stopped the moment it says
// it listens, by the handler that reads it, with nothing in between: whether
// it said so, whether the signal was sent, and the status it ended with.
async function stoppedAtOnce(at: string) {
  const child = spawn(process.execPath, ["server.mjs", "--socket", at], {
    cwd: web,
    env: environment(),
    stdio: ["ignore", "pipe", "ignore"],
  });
  onTestFinished(() => void child.kill("SIGKILL"));
  let said = "";
  let stopped = false;
  child.stdout?.on("data", (data: Buffer) => {
    said += data;
    if (!stopped && said.includes("listening on")) stopped = child.kill("SIGTERM");
  });
  const [status] = (await once(child, "close")) as [number | null];
  return { listened: said.includes(`listening on ${at}`), stopped, status };
}

// The status a server ended with, or where it listens if it started after all.
const endedOrListening = (server: Running) => Promise.race([server.ended, server.listening.catch(() => server.ended)]);

// A port of this machine that nothing listens on.
async function closedPort() {
  const taken = createServer().listen(0, "127.0.0.1");
  await once(taken, "listening");
  const { port } = taken.address() as AddressInfo;
  taken.close();
  await once(taken, "close");
  return port;
}

type Answer = { status: number; headers: IncomingHttpHeaders; body: Buffer; text: string };

function get(socketPath: string, path: string, host = "lab.test", method = "GET"): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const asked = request({ socketPath, path, method, headers: { host } }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (part: Buffer) => parts.push(part));
      res.on("end", () => {
        const body = Buffer.concat(parts);
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body, text: body.toString("utf8") });
      });
    });
    asked.on("error", reject);
    asked.end();
  });
}

// Two servers started at once on one path: one serves, the other ends saying
// why.
async function oneOfTwoServes(at: string) {
  const pair = [serveForTest("--socket", at), serveForTest("--socket", at)];
  const started = await Promise.allSettled(pair.map((server) => server.listening));
  expect(started.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);

  const lost = pair[started.findIndex(({ status }) => status === "rejected")];
  expect(await lost.ended).toBe(1);
  expect(lost.said()).toContain("another server is serving on it");
  expect((await get(at, "/")).status).toBe(200);
}

// A connection that asks for the page and never ends its request: the last
// byte of it stays unsent. Resolves once the server has given its whole
// answer, which it does without waiting for that byte.
async function heldOpen(socketPath: string) {
  const socket = connect(socketPath);
  onTestFinished(() => void socket.destroy());
  let heard = "";
  socket.on("data", (data: Buffer) => (heard += data));
  socket.on("error", () => {});
  socket.write("GET / HTTP/1.1\r\nhost: lab.test\r\ncontent-length: 1\r\n\r\n");
  await vi.waitFor(() => expect(heard).toContain("\r\n0\r\n\r\n"), { timeout: minute / 2 });
  expect(heard).toMatch(/^HTTP\/1\.1 200 /);
}

// A reader slower than the server. On one connection it asks eight times for
// the largest script of the build, far more than is kept for a reader that
// takes nothing, and takes nothing until `take`. Resolves once the first
// answer has begun; `take` resolves with the bodies of the answers the server
// gave before it closed the connection.
async function slowReader(socketPath: string) {
  const chunks = join(web, ".next", "static", "chunks");
  const [largest = ""] = readdirSync(chunks)
    .filter((name) => name.endsWith(".js"))
    .sort((a, b) => statSync(join(chunks, b)).size - statSync(join(chunks, a)).size);
  const asked = 8;
  const socket = connect(socketPath);
  onTestFinished(() => void socket.destroy());
  socket.on("error", () => {});
  socket.write(`GET /_next/static/chunks/${largest} HTTP/1.1\r\nhost: lab.test\r\n\r\n`.repeat(asked));
  await once(socket, "readable");

  return {
    asked,
    file: readFileSync(join(chunks, largest)),
    take: async () => {
      const parts: Buffer[] = [];
      socket.on("data", (part: Buffer) => parts.push(part));
      await once(socket, "close");
      const given = Buffer.concat(parts);
      const bodies: Buffer[] = [];
      for (let at = 0; at < given.length; ) {
        const headEnd = given.indexOf("\r\n\r\n", at);
        // An answer cut in its head: the bodies come one short.
        if (headEnd < 0) break;
        const head = given.subarray(at, headEnd).toString("latin1");
        expect(head).toMatch(/^HTTP\/1\.1 200 /);
        const length = Number(/\r\ncontent-length: (\d+)/i.exec(head)?.[1]);
        bodies.push(given.subarray(headEnd + 4, headEnd + 4 + length));
        at = headEnd + 4 + length;
      }
      return bodies;
    },
  };
}

const tags = (html: string, name: string) => html.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? [];
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const policyOf = (answer: Answer) => String(answer.headers["content-security-policy"] ?? "");
const nonceOf = (answer: Answer) => /'nonce-([^']+)'/.exec(policyOf(answer))?.[1];

// What an answer makes a browser fetch: the page's scripts, images and links,
// what its Link header preloads, and what its stylesheets name.
async function fetched(socket: string, answer: Answer) {
  const links = tags(answer.text, "link");
  const stylesheets = links
    .filter((tag) => attr(tag, "rel") === "stylesheet")
    .map((tag) => attr(tag, "href") ?? "");
  const preloaded = String(answer.headers.link ?? "")
    .split(",")
    .flatMap((entry) => /<([^>]*)>/.exec(entry)?.[1] ?? []);

  let css = "";
  const named: string[] = [];
  for (const href of stylesheets) {
    const sheet = await get(socket, href);
    expect(sheet.status, href).toBe(200);
    expect(sheet.headers["content-type"]).toMatch(/^text\/css/);
    css += sheet.text;
    for (const [, url = ""] of sheet.text.matchAll(/url\(["']?([^"')]+)/g)) {
      // A browser resolves it against the stylesheet, on whatever host it names.
      const { host, pathname } = new URL(url, `http://lab.test${href}`);
      named.push(host === "lab.test" ? pathname : url);
    }
  }

  return {
    scripts: tags(answer.text, "script").flatMap((tag) => attr(tag, "src") ?? []),
    stylesheets,
    fonts: named.filter((url) => url.endsWith(".woff2")),
    // The stylesheets as one text, lower case and without spaces.
    css: css.toLowerCase().replace(/\s+/g, ""),
    all: [...tags(answer.text, "script"), ...tags(answer.text, "img")]
      .flatMap((tag) => attr(tag, "src") ?? [])
      .concat(links.map((tag) => attr(tag, "href") ?? ""), preloaded, named),
  };
}

function expectEveryScriptToCarryTheNonce(answer: Answer) {
  const nonce = nonceOf(answer);
  expect(nonce, policyOf(answer)).toMatch(/^[A-Za-z0-9+/]{22,}=*$/);
  const scripts = tags(answer.text, "script");
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) expect(attr(script, "nonce"), script).toBe(nonce);
  for (const style of tags(answer.text, "style")) expect(attr(style, "nonce"), style).toBe(nonce);
  expect(answer.text).not.toMatch(/\sstyle="/);
}

describe("a build made to be served under /next", { timeout: minute }, () => {
  let dir: string;
  let socket: string;
  let server: Running;

  beforeAll(async () => {
    await build("/next");
    dir = socketDir();
    socket = join(dir, "web.sock");
    // Nothing tells the server the base path: it is the build's.
    server = run(["server.mjs", "--socket", socket], { LAB_WEB_SIGN_IN: "on" });
    await server.listening;
  }, 10 * minute);

  afterAll(async () => {
    await server?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  test("serves its page and everything the page fetches there", async () => {
    const page = await get(socket, "/next");
    expect(page.status).toBe(200);
    expectEveryScriptToCarryTheNonce(page);

    const { all, scripts, stylesheets, fonts } = await fetched(socket, page);
    expect(scripts.length).toBeGreaterThan(0);
    expect(stylesheets.length).toBeGreaterThan(0);
    expect(fonts.length).toBeGreaterThan(0);
    for (const url of all) {
      expect(url).toMatch(/^\/next\/_next\//);
      expect((await get(socket, url)).status, url).toBe(200);
    }
  });

  test("gives nobody the error document Next builds ahead", async () => {
    const built = await get(socket, "/next/_global-error");
    expect(built.status).toBe(307);
    expect(built.headers.location).toContain("/next/sign-in");
  });

  test("refuses both allowed and hidden reads before reaching the relay", async () => {
    for (const path of ["/next/relay/api/devices", "/next/relay/api/people", "/next/live"]) {
      expect((await get(socket, path)).status).toBe(403);
    }
  });

  signingIn("/next", (port, env) => run(["server.mjs", "--port", String(port)], env), "wire");
  signingIn("/next", (port, env) => run(["server.mjs", "--port", String(port)], env));

  test("after the switch the preview still answers Deploy but cannot sign anyone in", async () => {
    const at = join(dir, "idle.sock");
    const idle = forTest(serve("--socket", at));
    await idle.listening;
    const home = await get(at, "/next");
    expect((await get(at, "/next", "lab.omarchy-mac.org")).status).toBe(200);
    expect(home.status).toBe(200);
    expect(home.text).not.toContain("Sign in with GitHub");
    expect((await fetched(at, home)).stylesheets.length).toBeGreaterThan(0);
    expect((await get(at, "/next/sign-in")).status).toBe(404);
    expect((await get(at, "/next/auth/callback/github")).status).toBe(404);
  });

  test("shows only sign-in even when sign-in cannot start here", async () => {
    // The health check at the base path gets the sign-in page.
    const signIn = await get(socket, "/next/sign-in?return=%2Fstatus");
    expect(signIn.status).toBe(200);
    expect(signIn.text).toMatch(/action="\/next\/auth\/sign-in\/social"/);
    expect(signIn.text).toMatch(/name="return" value="\/status"/);
    expect(policyOf(signIn)).toMatch(/form-action 'self' https:\/\/github\.com;/);
    expect((await get(socket, "/next")).text).toContain("Sign in with GitHub");
  });

  test("the Docs preview also asks for sign-in", async () => {
    const answer = await get(socket, "/next/docs/%73earch");
    expect(answer.status).toBe(307);
    expect(answer.headers.location).toContain("/next/sign-in");
  });

  test("serves nothing at the root", async () => {
    expect((await get(socket, "/")).status).toBe(404);
    const [stylesheet = ""] = (await fetched(socket, await get(socket, "/next"))).stylesheets;
    expect((await get(socket, stylesheet)).status).toBe(200);
    expect((await get(socket, stylesheet.replace(/^\/next/, ""))).status).toBe(404);
  });
});

// The Lab address's pages a signed-out viewer may open (Status asks labd, and
// with no labd here shows the Dark page), and those that show labd's answers
// from fixtures until they call labd: built without LAB_WEB_FIXTURES=1 they
// are not found.
const labPages = ["/", "/status"];
const fixturePages = ["/terms", "/sign-in/mac/signed-out", "/sign-in/mac/maintainer", "/sign-in/mac/0123456789abcdef"];

describe("the web, built and served on a Unix socket", { timeout: minute }, () => {
  let dir: string;
  let socket: string;
  let server: Running;
  let page: Answer;

  beforeAll(async () => {
    await build("");
    dir = socketDir();
    socket = join(dir, "web.sock");
    // Exercise the standalone build without sign-in or labd.
    server = run(["server.mjs", "--socket", socket], { LAB_WEB_SIGN_IN: "off" });
    await server.listening;
    page = await get(socket, "/theme");
  }, 10 * minute);

  afterAll(async () => {
    await server?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  test.each(["GET", "HEAD"])("retired preview links on the Lab address (%s)", async method => {
    const host = "lab.omarchy-mac.org";
    for (const path of ["", "/", "/results/models/j416c", "//elsewhere.example", "/\\elsewhere.example", "/%2f%2Felsewhere.example", "/%5Celsewhere.example"]) {
      const query = "?back=%2Fnext&x=1&x=2";
      const answer = await get(socket, "/next" + path + query, host, method);
      expect(answer.status, path).toBe(307);
      expect(answer.headers.location).toBe("https://" + host + (path || "/") + query);
      expect(answer.headers["cache-control"]).toBe("private, no-store");
    }
    for (const other of ["docs.omarchy-mac.org", "elsewhere.example"]) {
      expect((await get(socket, "/next/results", other, method)).headers.location).toBeUndefined();
    }
    expect((await get(socket, "/nextdoor", host, method)).headers.location).toBeUndefined();
    expect((await get(socket, "/next/results", host, "POST")).headers.location).toBeUndefined();
  });

  test("old Results links can return to the old site after a switch back", async () => {
    for (const path of ["/r/sample", "/reports/sample", "/compares/sample", "/matrix"]) {
      const answer = await get(socket, path);
      expect(answer.status, path).toBe(307);
      expect(answer.headers["cache-control"], path).toBe("private, no-store");
    }
  });

  test("serves a page in the design's theme", async () => {
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toMatch(/^text\/html/);

    // Dark only, and marked so that menus and dialogs drawn outside the page share the theme.
    const html = tags(page.text, "html")[0] ?? "";
    expect(attr(html, "class")?.split(" ")).toContain("dark");
    expect(html).toMatch(/\sdata-lab\b/);

    const { css } = await fetched(socket, page);
    for (const declared of [
      "color-scheme:dark",
      "--canvas:#09090b",
      "--surface-card:#111214",
      "--brand:#caff04",
      "--radius:6px",
      // A colour for each Mac.
      "--chart-1:#45d4bd",
      "--chart-2:#caff04",
      "--chart-3:#78beff",
      "--chart-4:#b69af9",
      "--chart-5:#f589ab",
      "--chart-6:#f2bb68",
      // The states' colours.
      "--status-idle:#74dca3",
      "--status-leased:#78beff",
      "--status-booting:#f2bb68",
      "--status-needs-hands:#ff7885",
      "--status-recovering:#b69af9",
    ]) {
      expect(css).toContain(declared);
    }

    // The states' words, as the design has them.
    for (const word of [
      "Idle",
      "Needs baseline",
      "Paused",
      "Outside its window",
      "Leased",
      "Running a job",
      "Booting",
      "Needs hands",
      "Recovering",
      "Offline",
      "Left",
      "Hard reset",
    ]) {
      expect(page.text).toContain(`>${word}<`);
    }
  });

  test("signs nobody in when started with sign-in off", async () => {
    expect((await get(socket, "/sign-in")).status).toBe(404);
    expect((await get(socket, "/auth/callback/github?code=a&state=b")).status).toBe(404);
    expect(page.text).not.toMatch(/Sign in|Sign out/);
    expect(policyOf(page)).toMatch(/form-action 'self';/);
  });

  test("serves no style its policy refuses, on the pages that draw charts and SVG marks", async () => {
    // The same build, started as a developer starts it to see the pages with
    // their fixtures: Recharts' style attributes, and React's hidden
    // <svg style="display:none"> when its stream breaks inside an SVG, show
    // only on pages with data, and only as a server streams them.
    const own = socketDir();
    onTestFinished(() => rmSync(own, { recursive: true, force: true }));
    const at = join(own, "web.sock");
    const played = forTest(run(["server.mjs", "--socket", at], { LAB_WEB_FIXTURES: "1", LAB_WEB_FIXTURE_VIEWER: "maintainer" }));
    await played.listening;
    for (const path of [
      "/performance",
      "/performance/j414c/12c-38g",
      "/performance/j314s/10c-16g",
      "/performance/j413/8c-10g",
      "/fleet",
      "/fleet?mac=m2-max",
      "/macs/m2-max",
      "/jobs/1047",
    ]) {
      const answer = await get(at, path);
      expect(answer.status, path).toBe(200);
      expectEveryScriptToCarryTheNonce(answer);
      expect(refusedStyles(answer.text, nonceOf(answer)), path).toEqual([]);
    }
  });

  test("has no page that reads fixtures, and carries none of them", async () => {
    for (const path of ["/jobs", "/jobs/1047", "/performance", "/performance/j314s/10c-16g", "/fleet", "/fleet?mac=m2-max", "/macs/m2-max", "/macs/m2-max?tab=live"]) {
      expect((await get(socket, path)).status, path).toBe(404);
    }
    // What the build wrote, not Next's cache nor a development server's.
    const fixtures = join(web, "test", "fixtures");
    const names = new Set(["jobs", "performance", "fleet"].flatMap((page) => readdirSync(join(fixtures, page))));
    const marks = [
      "acquired m2-max under ada's Lease",
      "MacBook Pro (14-inch, M2 Max, 2023)",
      "stopped answering after two Hard resets",
      "gpu-smoke: frame 2400 of 2400",
    ];
    const built = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? (["cache", "dev"].includes(e.name) && dir === join(web, ".next") ? [] : built(join(dir, e.name))) : [join(dir, e.name)],
      );
    for (const file of built(join(web, ".next"))) {
      expect(names.has(file.split("/").at(-1)!), file).toBe(false);
      const body = readFileSync(file, "latin1");
      for (const mark of marks) expect(body.includes(mark), `${file} holds "${mark}"`).toBe(false);
    }
  });

  test("serves Geist and Geist Mono itself", async () => {
    const served: Buffer[] = [];
    for (const href of (await fetched(socket, page)).fonts) {
      const font = await get(socket, href);
      expect(font.status, href).toBe(200);
      expect(font.headers["content-type"]).toBe("font/woff2");
      served.push(font.body);
    }
    const files = ["Geist-Variable.woff2", "GeistMono-Variable.woff2"].map((name) =>
      readFileSync(join(web, "app", "fonts", name)),
    );
    expect(served).toHaveLength(files.length);
    for (const file of files) expect(served.some((body) => body.equals(file))).toBe(true);
  });

  test("makes a browser ask no other host for anything", async () => {
    // Everything the page fetches is a path on this host.
    const { all } = await fetched(socket, page);
    expect(all.length).toBeGreaterThan(0);
    for (const url of all) expect(url).toMatch(/^\/(?!\/)/);

    // And the policy names no host, so a browser would refuse one.
    const sources = policyOf(page)
      .split(";")
      .flatMap((directive) => directive.trim().split(/\s+/).slice(1));
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(source).toMatch(/^('self'|'none'|'strict-dynamic'|'nonce-[A-Za-z0-9+/=]+'|data:)$/);
    }
  });

  test("gives every script the nonce of its own request", async () => {
    expectEveryScriptToCarryTheNonce(page);
    expect(policyOf(page)).not.toMatch(/unsafe/);
    expect(policyOf(page)).toMatch(/(^|;)\s*default-src 'none'(;|$)/);

    const again = await get(socket, "/theme");
    expectEveryScriptToCarryTheNonce(again);
    expect(nonceOf(again)).not.toBe(nonceOf(page));
  });

  // Pages that read fixtures until the labd client lands: a build, served
  // without LAB_WEB_FIXTURES=1, shows none of them, and carries none.
  const played = [
    "/people",
    "/people?open=1003",
    "/builds",
    "/builds/b1220-084112-7c3e",
    "/builds/sets",
    "/builds/sets/aurora-7.2-rc3",
    "/candidates",
    "/candidates/aurora-7.2-rc3",
    "/releases",
    "/releases?open=2026.12.1",
    "/boot",
  ];
  const fixtureMarks = ["b1220-084112-7c3e", "Spare Mac, free most nights", "j1217-1130", "s2idle entry refused", "@hedy"];

  test.each(played)("answers %s with not found when it reads no fixtures", async (path) => {
    const answer = await get(socket, path);
    expect(answer.status).toBe(404);
    // What the address itself says comes back in the page; nothing else may.
    for (const mark of fixtureMarks.filter((m) => !path.includes(m))) expect(answer.text).not.toContain(mark);
  });

  test("holds no fixture in what it built", () => {
    const fixtures = join(web, "test", "fixtures");
    const names = new Set(
      readdirSync(fixtures, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => e.name),
    );
    const held: string[] = [];
    const walk = (at: string) => {
      for (const e of readdirSync(at, { withFileTypes: true })) {
        const path = join(at, e.name);
        if (e.isDirectory()) {
          if (e.name !== "cache") walk(path);
        } else if (e.isFile()) {
          if (names.has(e.name)) held.push(path);
          const text = readFileSync(path, "latin1");
          if (fixtureMarks.some((mark) => text.includes(mark))) held.push(path);
        }
      }
    };
    walk(join(web, ".next"));
    expect(held).toEqual([]);
  });

  test("gives a path with no page the policy too", async () => {
    const missing = await get(socket, "/no-such-page");
    expect(missing.status).toBe(404);
    expectEveryScriptToCarryTheNonce(missing);
    expect(missing.text).toContain(">Omarchy Mac Lab<");
  });

  test("shows nobody a page that plays labd from fixtures, and carries none of them", async () => {
    // My Macs, My account and lending read web/test/fixtures/ only where
    // LAB_WEB_FIXTURES=1, until the web calls labd.
    for (const path of [
      "/my-macs",
      "/my-macs?fixture=volunteer",
      "/my-macs/study-air",
      "/me",
      "/me?fixture=maintainer",
      "/lend",
      "/lend?fixture=signed-out",
      "/lend/confirm",
    ]) {
      expect((await get(socket, path)).status, path).toBe(404);
    }
    const built: string[] = [];
    const walk = (at: string) => {
      for (const entry of readdirSync(at, { withFileTypes: true })) {
        const path = join(at, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile()) built.push(path);
      }
    };
    walk(join(web, ".next"));
    for (const path of built) {
      expect(path).not.toMatch(/test[/\\]fixtures[/\\](my-macs|me|lend)[/\\]/);
      if (statSync(path).size > 20_000_000) continue;
      const bytes = readFileSync(path, "latin1");
      for (const played of ["study-air", "lab_example_not_a_real_token_value", "We have enough of this model for now."]) {
        expect(bytes.includes(played), `${played} in ${path}`).toBe(false);
      }
    }
  });

  test("gives nobody the error document Next builds ahead", async () => {
    // Next makes its page for a failure of the server once, when the app is
    // built, so that one carries no nonce. Its path answers as any with no page.
    const built = await get(socket, "/_global-error");
    expect(built.status).toBe(404);
    expectEveryScriptToCarryTheNonce(built);
    expect(built.text).toContain("Not found");
  });

  // The encoded name misses the literal search route. Like an unknown
  // report or job, it needs a complete document even without scripts.
  test.each([
    ["/results/reports/missing", "lab.test", "The lab has no page at this address.", "Lab"],
    ["/jobs/999999", "lab.test", "The lab has no page at this address.", "Lab"],
    ["/%73earch", "docs.omarchy-mac.org", "The docs have no page at this address.", "Docs"],
    ["/docs/%73earch", "lab.test", "The docs have no page at this address.", "Docs"],
  ])("draws a 404 decided by the page at %s", async (path, host, words, site) => {
    const own = socketDir();
    onTestFinished(() => rmSync(own, { recursive: true, force: true }));
    const at = join(own, "web.sock");
    const played = forTest(run(["server.mjs", "--socket", at], { LAB_WEB_FIXTURES: "1", LAB_WEB_FIXTURE_VIEWER: "maintainer" }));
    await played.listening;
    const answer = await get(at, path, host);
    expect(answer.status).toBe(404);
    expectEveryScriptToCarryTheNonce(answer);
    const shown = new JSDOM(answer.text.replace(/<script\b[^]*?<\/script>/g, "")).window.document;
    expect(shown.title).toBe(`Not found · Omarchy Mac ${site}`);
    expect(shown.documentElement.id).not.toBe("__next_error__");
    expect(shown.querySelector("h1")?.textContent).toBe("Not found");
    expect(shown.querySelector("main")?.textContent).toContain(words);
  });

  test("asks a signed-out viewer to sign in even for a missing job", async () => {
    const own = socketDir();
    onTestFinished(() => rmSync(own, { recursive: true, force: true }));
    const at = join(own, "web.sock");
    const played = forTest(run(["server.mjs", "--socket", at], { LAB_WEB_FIXTURES: "1" }));
    await played.listening;
    const answer = await get(at, "/jobs/999999");
    expect(answer.status).toBe(200);
    expectEveryScriptToCarryTheNonce(answer);
    const shown = new JSDOM(answer.text.replace(/<script\b[^]*?<\/script>/g, "")).window.document;
    // The stream also carries the busy job loading screen.
    expect(shown.querySelector("main:not([aria-busy]) h1")?.textContent).toBe("Sign in to see this page");
    expect(shown.querySelector("main a")?.getAttribute("href")).toBe("/sign-in");
  });

  test("draws its not-found page on the server for every page that is not found", async () => {
    for (const path of [...fixturePages, "/me", "/lend", "/results", "/no-such-page", "/_global-error", "/docs/no-such", "/docs/kernels/nope"]) {
      const answer = await get(socket, path);
      expect(answer.status, path).toBe(404);
      expectEveryScriptToCarryTheNonce(answer);
      expect(answer.text, path).not.toContain("__next_error__");
      const shown = new JSDOM(answer.text.replace(/<script\b[^]*?<\/script>/g, "")).window.document;
      expect(shown.documentElement.lang, path).toBe("en");
      const words = path.startsWith("/docs/") ? "The docs have no page at this address." : "The lab has no page at this address.";
      expect(shown.querySelector("h1")?.textContent, path).toBe("Not found");
      expect(shown.body.textContent, path).toContain(words);
    }
  });

  test("sets no cookie for a signed-out viewer", async () => {
    const { all } = await fetched(socket, page);
    for (const path of [...labPages, ...fixturePages, "/theme", "/no-such-page", ...all]) {
      const answer = await get(socket, path);
      expect(answer.headers["set-cookie"], path).toBeUndefined();
    }
  });

  test("serves the Lab address's pages to a signed-out viewer, each with the terms in its footer", async () => {
    for (const path of [...labPages, ...fixturePages, "/no-such-page"]) {
      const answer = await get(socket, path);
      expect(answer.status, path).toBe(labPages.includes(path) ? 200 : 404);
      expectEveryScriptToCarryTheNonce(answer);
      const { document } = new JSDOM(answer.text).window;
      if (path === "/status") expect(document.body.textContent).toContain("Omarchy Mac Lab cannot be reached right now");
      const terms = [...document.querySelectorAll("footer a")].find((a) => a.textContent === "Terms");
      expect(terms?.getAttribute("href"), path).toBe("/terms");
    }
  });

  test("reads no fixture and carries none: a page that would show one is not found", async () => {
    // What only the fixtures say: a Status part, a lab sign-in's refusal, the terms' digest.
    const told = ["release v1.4.2", "needs their own Lease on m2-max", "95acc62011fc090b81380fb1fc68c514b888ac3558e97b37d652f5b1481c71b7"];
    const files = readdirSync(join(web, ".next"), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(file, "latin1");
      for (const word of told) expect(text.includes(word), `${file} holds "${word}"`).toBe(false);
    }
    for (const path of fixturePages) {
      const answer = await get(socket, path);
      expect(answer.status, path).toBe(404);
      expectEveryScriptToCarryTheNonce(answer);
      for (const word of told) expect(answer.text, path).not.toContain(word);
    }
  });

  test("passes axe on the Lab address's pages", async () => {
    for (const path of [...labPages, ...fixturePages, "/no-such-page"]) {
      const { window } = new JSDOM((await get(socket, path)).text, { runScripts: "outside-only", pretendToBeVisual: true });
      window.eval(axe.source);
      const result = await (window as unknown as { axe: typeof axe }).axe.run(window.document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
      });
      const violations = result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`);
      expect(violations, path).toEqual([]);
    }
  });

  test("makes its socket for its owner and its group alone, and beside it only the folder of its turns", () => {
    const made = lstatSync(socket, { bigint: true });
    expect(Number(made.mode & 0o777n)).toBe(0o660);
    expect(readdirSync(dir).sort()).toEqual(["web.sock", "web.sock.turns"]);
    expect(statSync(`${socket}.turns`).mode & 0o777).toBe(0o700);
    expect(readdirSync(`${socket}.turns`)).toEqual(["1"]);
    expect(lstatSync(join(`${socket}.turns`, "1"), { bigint: true }).ino).toBe(made.ino);
  });

  test("keeps an idle connection longer than the tunnel does", () => {
    // cloudflared drops an idle connection to its origin after 90 s
    // (deploy/cloudflared.yml): the server must never close one first.
    const kept = /^timeout=(\d+)$/.exec(String(page.headers["keep-alive"]))?.[1];
    expect(Number(kept)).toBeGreaterThan(90);
  });

  test("leaves a socket to the server that is serving on it", async () => {
    const second = serveForTest("--socket", socket);
    expect(await second.ended).toBe(1);
    expect(second.said()).toContain("another server is serving on it");
    expect((await get(socket, "/")).status).toBe(200);
  });

  test("lets one of two servers started at once have the socket", async () => {
    await oneOfTwoServes(join(dir, "raced.sock"));
  });

  test("lets one of two servers started at once have a dead server's socket", async () => {
    const at = join(dir, "dead.sock");
    const dead = serveForTest("--socket", at);
    await dead.listening;
    await dead.stop("SIGKILL");

    await oneOfTwoServes(at);
  });

  test("leaves a dead server's socket to the server whose turn it is", async () => {
    const at = join(dir, "turn.sock");
    const dead = serveForTest("--socket", at);
    await dead.listening;
    await dead.stop("SIGKILL");
    const left = lstatSync(at, { bigint: true }).ino;

    // The test plays a server that has taken the turn after the dead one's
    // and has not got to the path yet.
    const playing = createServer().listen(join(dir, "playing"));
    onTestFinished(() => void playing.close());
    await once(playing, "listening");
    linkSync(join(dir, "playing"), join(`${at}.turns`, "2"));

    const late = serveForTest("--socket", at);
    expect(await endedOrListening(late)).toBe(1);
    expect(late.said()).toContain("another server is serving on it");
    expect(lstatSync(at, { bigint: true }).ino).toBe(left);
  });

  test("takes the turn after the last one, however that server ended", async () => {
    const at = join(dir, "again.sock");
    const taken = () => readdirSync(`${at}.turns`);
    const first = serveForTest("--socket", at);
    await first.listening;
    expect(taken()).toEqual(["1"]);
    expect(await first.stop()).toBe(0);
    expect(existsSync(at)).toBe(false);
    // The last turn's name stays, so that the next one is new.
    expect(taken()).toEqual(["1"]);

    const second = serveForTest("--socket", at);
    await second.listening;
    expect(taken()).toEqual(["2"]);
    expect((await get(at, "/")).status).toBe(200);
  });

  test("leaves what is beside its path, whatever its name", async () => {
    const at = join(dir, "beside.sock");
    // Servers before it took turns 1 to 3.
    for (let turn = 1; turn <= 3; turn++) {
      const before = serveForTest("--socket", at);
      await before.listening;
      expect(await before.stop()).toBe(0);
    }
    // A file, and a socket another program serves on, named as turns.
    writeFileSync(`${at}.1`, "kept");
    const other = createServer().listen(`${at}.2`);
    onTestFinished(() => void other.close());
    await once(other, "listening");
    const its = lstatSync(`${at}.2`, { bigint: true }).ino;

    const next = serveForTest("--socket", at);
    await next.listening;
    expect(readFileSync(`${at}.1`, "utf8")).toBe("kept");
    expect(lstatSync(`${at}.2`, { bigint: true }).ino).toBe(its);
  });

  test("takes back in the folder of its turns only the sockets of servers that ended", async () => {
    const at = join(dir, "kept.sock");
    const turn = (n: number) => join(`${at}.turns`, String(n));
    // Servers before it took turns 1 to 4 and ended.
    for (let n = 1; n <= 4; n++) {
      const before = serveForTest("--socket", at);
      await before.listening;
      expect(await before.stop()).toBe(0);
    }
    // Named as earlier turns: a file, a symbolic link, and a socket another
    // program serves on.
    writeFileSync(turn(1), "kept");
    const target = join(dir, "kept.target");
    writeFileSync(target, "kept");
    symlinkSync(target, turn(2));
    const other = createServer().listen(turn(3));
    onTestFinished(() => void other.close());
    await once(other, "listening");
    const its = lstatSync(turn(3), { bigint: true }).ino;

    const next = serveForTest("--socket", at);
    await next.listening;
    expect(readdirSync(`${at}.turns`).sort()).toEqual(["1", "2", "3", "5"]);
    expect(readFileSync(turn(1), "utf8")).toBe("kept");
    expect(readlinkSync(turn(2))).toBe(target);
    expect(readFileSync(target, "utf8")).toBe("kept");
    expect(lstatSync(turn(3), { bigint: true }).ino).toBe(its);
    expect(await next.stop()).toBe(0);
    for (const n of [1, 2, 3]) expect(next.said()).toContain(`${turn(n)}: left there`);
  });

  test("leaves at its stop a socket that is no longer its own", async () => {
    const at = join(dir, "taken.sock");
    const other = join(dir, "other.sock");
    const first = serveForTest("--socket", at);
    const second = serveForTest("--socket", other);
    await Promise.all([first.listening, second.listening]);
    // The second server's socket takes the first one's path.
    renameSync(other, at);

    expect(await first.stop()).toBe(0);
    expect((await get(at, "/")).status).toBe(200);
  });

  test("leaves at its path what is not a socket", async () => {
    const at = join(dir, "notes.sock");
    writeFileSync(at, "kept");

    const refused = serveForTest("--socket", at);
    expect(await endedOrListening(refused)).toBe(1);
    expect(refused.said()).toContain("something that is not a socket is there");
    expect(readFileSync(at, "utf8")).toBe("kept");
  });

  test("leaves where its turns go what is not a folder", async () => {
    const at = join(dir, "noted.sock");
    writeFileSync(`${at}.turns`, "kept");

    const refused = serveForTest("--socket", at);
    expect(await endedOrListening(refused)).toBe(1);
    expect(refused.said()).toContain("something that is not a folder is there");
    expect(readFileSync(`${at}.turns`, "utf8")).toBe("kept");
    expect(existsSync(at)).toBe(false);
  });

  test("leaves where its turns go a folder that is not its user's alone", async () => {
    const at = join(dir, "open.sock");
    const turns = `${at}.turns`;
    mkdirSync(turns);
    chmodSync(turns, 0o755);
    writeFileSync(join(turns, "kept"), "kept");

    const refused = serveForTest("--socket", at);
    expect(await endedOrListening(refused)).toBe(1);
    expect(refused.said()).toContain("a folder that is not this user's alone is there");
    expect(statSync(turns).mode & 0o777).toBe(0o755);
    expect(readdirSync(turns)).toEqual(["kept"]);
    expect(existsSync(at)).toBe(false);
  });

  test("leaves a socket it cannot tell is dead", async ({ skip }) => {
    // Root is let into any socket, so nothing is in doubt for it.
    if (process.getuid?.() === 0) skip();
    const at = join(dir, "shut.sock");
    const first = serveForTest("--socket", at);
    await first.listening;
    chmodSync(at, 0o000);

    const second = serveForTest("--socket", at);
    expect(await endedOrListening(second)).toBe(1);
    expect(second.said()).toContain("cannot tell whether a server is serving on it");

    chmodSync(at, 0o660);
    expect((await get(at, "/")).status).toBe(200);
  });

  test("asks a socket whose name is a number as a socket, not as that port", async () => {
    // A connection to a port nothing listens on is refused, as one to a dead
    // server's socket is.
    const name = String(await closedPort());
    const start = () => forTest(run([join(web, "server.mjs"), "--socket", name], {}, dir));
    const first = start();
    await first.listening;

    const second = start();
    expect(await endedOrListening(second)).toBe(1);
    expect(second.said()).toContain("another server is serving on it");
    expect((await get(join(dir, name), "/")).status).toBe(200);
  });

  test("takes over the socket a dead server left", async () => {
    const left = join(dir, "left.sock");
    const first = serveForTest("--socket", left);
    await first.listening;
    await first.stop("SIGKILL");
    expect(existsSync(left)).toBe(true);

    const second = serveForTest("--socket", left);
    await second.listening;
    expect((await get(left, "/")).status).toBe(200);
    expect(await second.stop()).toBe(0);
    expect(existsSync(left)).toBe(false);
  });

  test("serves again on a path as long as a socket's may be", async () => {
    // 103 bytes, as long as macOS lets a socket's path be: the names of its
    // turns are longer.
    const at = join(dir, "r".repeat(103 - dir.length - 1));
    for (let start = 1; start <= 2; start++) {
      const server = serveForTest("--socket", at);
      await server.listening;
      expect((await get(at, "/")).status).toBe(200);
      expect(await server.stop()).toBe(0);
    }
  });

  test("does not start on a path longer than a socket's may be, and says why", async () => {
    const at = join(dir, "x".repeat(110 - dir.length - 1));
    const refused = serveForTest("--socket", at);
    expect(await endedOrListening(refused)).toBe(1);
    expect(refused.said()).toContain(`${at}: too long`);
    expect(existsSync(at)).toBe(false);
    expect(existsSync(`${at}.turns`)).toBe(false);
  });

  test("gives a slow reader every answer that was on its way at a stop", async () => {
    const at = join(dir, "slow.sock");
    const busy = serveForTest("--socket", at);
    await busy.listening;
    const reader = await slowReader(at);

    void busy.stop();
    await vi.waitFor(() => expect(existsSync(at)).toBe(false), { timeout: minute / 2 });
    // The answers are not given yet, so the server has not ended.
    expect(await Promise.race([busy.ended, after(300, "still running")])).toBe("still running");

    const bodies = await reader.take();
    expect(bodies).toHaveLength(reader.asked);
    for (const body of bodies) expect(body.equals(reader.file)).toBe(true);
    expect(await busy.ended).toBe(0);
  });

  test("ends 5 s after a stop with what a reader has not taken, and says so", async () => {
    const at = join(dir, "stuck.sock");
    const busy = serveForTest("--socket", at);
    await busy.listening;
    await slowReader(at);

    const stopped = performance.now();
    expect(await busy.stop()).toBe(1);
    const took = performance.now() - stopped;
    expect(busy.said()).toContain("stopped with connections still open");
    expect(took).toBeGreaterThan(4900);
    expect(took).toBeLessThan(9000);
  });

  test("stops, and is not killed, when stopped the moment it says it listens", async () => {
    const at = join(dir, "quick.sock");
    for (let round = 1; round <= 10; round++) {
      expect(await stoppedAtOnce(at), `round ${round}`).toEqual({ listened: true, stopped: true, status: 0 });
    }
  });

  test("does not wait at a stop for a request whose answer is given", async () => {
    const at = join(dir, "held.sock");
    const kept = serveForTest("--socket", at);
    await kept.listening;
    await heldOpen(at);

    // A stop that had waited would have ended as one that is cut does.
    expect(await kept.stop()).toBe(0);
  });

  test("listens on a loopback port when asked for one", async () => {
    const onPort = serveForTest("--port", "0");
    const address = await onPort.listening;
    expect(address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect((await fetch(address)).status).toBe(200);
    await onPort.stop();
  });

  test("does not start without being told where to listen", async () => {
    const lost = serveForTest();
    expect(await lost.ended).toBe(2);
    expect(lost.said()).toContain("usage: node server.mjs");
  });

  describe("the Docs address", () => {
    const docs = "docs.omarchy-mac.org";
    let docsDir: string;
    let docsSocket: string;
    let docsServer: Running;
    const page = (path: string, host = docs) => get(docsSocket, path, host);

    beforeAll(async () => {
      docsDir = socketDir();
      docsSocket = join(docsDir, "web.sock");
      // The pages the web reads are the ones LAB_DOCS_DIR names.
      docsServer = run(["server.mjs", "--socket", docsSocket], { LAB_DOCS_DIR: join(web, "test", "fixtures", "docs") });
      await docsServer.listening;
    });

    afterAll(async () => {
      await docsServer?.stop();
      if (docsDir) rmSync(docsDir, { recursive: true, force: true });
    });

    test("the same build serves the Lab address and signs people in there", async () => {
      const host = "lab.omarchy-mac.org";
      const home = await page("/", host);
      expect(home.status).toBe(200);
      expect(home.text).toContain("/install/lab");
      const signIn = await page("/sign-in", host);
      expect(signIn.status).toBe(200);
      expect(signIn.text).toContain('action="/auth/sign-in/social"');
    });

    test("shows a page at its root, in the docs shell", async () => {
      const answer = await page("/kernels/boot-once");
      expect(answer.status).toBe(200);
      expectEveryScriptToCarryTheNonce(answer);
      expect(policyOf(answer)).toMatch(/(^|;)\s*default-src 'none'(;|$)/);
      expect(policyOf(answer)).not.toMatch(/unsafe/);

      const text = answer.text;
      expect(tags(text, "title")[0] && /<title>([^<]*)/.exec(text)?.[1]).toBe("Boot a kernel once · Omarchy Mac Docs");
      // The sidebar, from the folders and nav.json, the page marked.
      for (const title of ["Use the lab", "Lease a Mac", "Kernels", "Available builds", "Default kernel", "Reference"]) {
        expect(text).toContain(`>${title}<`);
      }
      expect(text).toMatch(/<a [^>]*href="\/kernels\/boot-once"[^>]*aria-current="page"|<a [^>]*aria-current="page"[^>]*href="\/kernels\/boot-once"/);
      // Without script the pages are never folded away.
      expect(tags(text, "div").find((tag) => attr(tag, "id") === "_pages")).not.toMatch(/class="[^"]*\bhidden\b/);
      // Breadcrumbs, the contents, previous and next, the day it last changed.
      expect(text).toMatch(/<nav aria-label="Breadcrumb"/);
      expect(text).toContain(">On this page<");
      expect(text).toContain('href="#procedure"');
      expect(text).toMatch(/<h2 [^>]*id="boot-times"/);
      expect(text).toMatch(/>Previous<[^]*>Available builds</);
      expect(text).toMatch(/>Next<[^]*>Default kernel</);
      expect(text).toMatch(/Last changed <time dateTime="\d{4}-\d{2}-\d{2}">/i);
      // A link between pages is the other page's address here; one to an ADR
      // or the spec is the Markdown file on GitHub.
      expect(text).toContain('href="/kernels/available-builds"');
      expect(text).toContain('href="https://github.com/omacom/omarchy-maclab/blob/main/docs/adr/0007-the-lab-web-in-nextjs.md"');
      expect(text).toContain('href="https://github.com/omacom/omarchy-maclab/blob/main/docs/spec/spec.md"');
      // The lab's own elements: a command to copy, a Note, a Warning, a chart.
      expect(text).toContain('aria-label="Copy command"');
      expect(text).toContain(">Note<");
      expect(text).toContain(">Warning<");
      expect(text).toMatch(/<svg [^>]*role="img"/);

      // Everything the page fetches is the web's own.
      const { all } = await fetched(docsSocket, answer);
      for (const url of all) {
        expect(url).toMatch(/^\/(?!\/)/);
        expect((await page(url)).status, url).toBe(200);
      }
    });

    test("shows the same pages under /docs on another address", async () => {
      const answer = await page("/docs/kernels/boot-once", "lab.test");
      expect(answer.status).toBe(200);
      expect(answer.text).toContain('href="/docs/kernels/available-builds"');
      expect((await page("/docs", "lab.test")).status).toBe(200);
    });

    test("shows a page without what could run in it", async () => {
      const answer = await page("/reference/odd-markup");
      expect(answer.status).toBe(200);
      expect(answer.text).toContain("the word zanzibar stays");
      expectEveryScriptToCarryTheNonce(answer);
      for (const left of ["ran-a-", "ran-an-", "ranAFrame", "example.org", "<iframe", "srcdoc", "collect", "secret", "Send it", "javascript:", "data:text/html", "onclick", "display: none"]) {
        expect(answer.text, left).not.toContain(left);
      }
      // The four links are their text alone.
      for (const link of ["a javascript link", "an encoded one", "a data link", "a protocol-relative link"]) {
        expect(answer.text).toContain(`<span>${link}</span>`);
      }
    });

    test("shows a chart it cannot read as a note", async () => {
      const answer = await page("/reference/broken-chart");
      expect(answer.status).toBe(200);
      expect(answer.text.match(/>A chart is not shown here: its data does not fit the chart schema\.</g)).toHaveLength(2);
      expect(answer.text).not.toMatch(/<svg [^>]*role="img"/);
    });

    test("finds a word from any page, in the web alone", async () => {
      const words: Record<string, string> = {
        benchmarks: "/use-the-lab/overview",
        person: "/use-the-lab/lease",
        builder: "/kernels/available-builds",
        uname: "/kernels/boot-once",
        returns: "/kernels/default-kernel",
        zanzibar: "/reference/odd-markup",
        schema: "/reference/broken-chart",
      };
      // The pages the search page lists, and nothing else of it.
      const found = (answer: Answer) =>
        [...new JSDOM(answer.text).window.document.querySelectorAll("main ol a")].map((link) => link.getAttribute("href"));
      for (const [word, href] of Object.entries(words)) {
        const answer = await page(`/search?q=${word}`);
        expect(answer.status, word).toBe(200);
        expect(found(answer), word).toEqual([href]);
      }
      expect(found(await page("/search?q=kernel"))).toEqual(
        expect.arrayContaining(["/kernels/boot-once", "/kernels/default-kernel", "/use-the-lab/overview"]),
      );
      // The field holds the words searched for.
      expect(new JSDOM((await page("/search?q=uname")).text).window.document.querySelector<HTMLInputElement>('input[name="q"]')?.value).toBe("uname");
      const none = await page("/search?q=xylophone");
      expect(found(none)).toEqual([]);
      expect(none.text).toContain("No page has “xylophone”.");
      const { all } = await fetched(docsSocket, none);
      for (const url of all) expect(url).toMatch(/^\/(?!\/)/);
    });

    test("sets no cookie and shows no sign-in", async () => {
      const shell = await page("/kernels/boot-once");
      const { all } = await fetched(docsSocket, shell);
      for (const path of ["/", "/kernels/boot-once", "/kernels", "/search?q=kernel", "/no-such-page", "/auth/sign-in", ...all]) {
        const answer = await page(path);
        expect(answer.headers["set-cookie"], path).toBeUndefined();
        if (/^text\/html/.test(String(answer.headers["content-type"]))) {
          // What a reader sees: the page without its scripts.
          const shown = answer.text.replace(/<script\b[^]*?<\/script>/g, "");
          expect(shown, path).not.toMatch(/sign[ -]?in|log[ -]?in|account/i);
        }
      }
    });

    test("answers a page it does not have with not found, under the policy", async () => {
      for (const path of ["/no-such-page", "/kernels/no-such-page", "/kernels/boot-once/more", "/kernels/..%2f..%2fnav.json", "/_global-error"]) {
        const answer = await page(path);
        expect(answer.status, path).toBe(404);
        expectEveryScriptToCarryTheNonce(answer);
        // Drawn on the server: the Docs address's own not-found page.
        const shown = answer.text.replace(/<script\b[^]*?<\/script>/g, "");
        expect(shown, path).toContain("The docs have no page at this address.");
        expect(shown, path).toContain("Omarchy Mac Docs");
      }
      expect((await page("/kernels")).headers.location).toBe("/kernels/available-builds");
    });

    test("passes axe in its shell", async () => {
      for (const path of ["/kernels/boot-once", "/", "/search?q=kernel", "/reference/broken-chart"]) {
        const { window } = new JSDOM((await page(path)).text, { runScripts: "outside-only", pretendToBeVisual: true });
        window.eval(axe.source);
        const result = await (window as unknown as { axe: typeof axe }).axe.run(window.document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
        });
        const violations = result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`);
        expect(violations, path).toEqual([]);
      }
    });
  });

  const serveWeb = (port: number, env: Record<string, string>) => run(["server.mjs", "--port", String(port)], env);
  signingIn("", serveWeb, "wire");
  signingIn("", serveWeb);
  signingIn("", serveWeb, "hardening");
});

// The built web against a real labd on this machine, through a stand-in for
// labd's socket that keeps every byte the web sends it. It uses the build the
// group above leaves in .next.
describe("the built web, calling a real labd", { timeout: 3 * minute }, () => {
  let labd: Labd;
  let dir: string;
  let socket: string;
  let server: Running;
  let tap: ReturnType<typeof createServer>;
  let sent = "";

  beforeAll(async () => {
    labd = await startLabd();
    dir = socketDir();
    const between = join(dir, "labd.sock");
    tap = createServer((from) => {
      const to = connect(labd.socket);
      from.on("data", (data: Buffer) => (sent += data.toString("latin1")));
      from.pipe(to).pipe(from);
      from.on("error", () => to.destroy());
      to.on("error", () => from.destroy());
    });
    await new Promise<void>((resolve) => tap.listen(between, resolve));
    socket = join(dir, "web.sock");
    server = run(["server.mjs", "--socket", socket], { LAB_WEB_LABD_SOCKET: between, LAB_WEB_PASS_KEY: labd.keyFile });
    await server.listening;
  }, 3 * minute);

  afterAll(async () => {
    await server?.stop();
    await new Promise((resolve) => tap?.close(resolve));
    await labd?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function send(method: string, path: string, headers: Record<string, string> = {}): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const asked = request({ socketPath: socket, method, path, headers: { host: "lab.omarchy-mac.org", ...headers } }, (res) => {
        const parts: Buffer[] = [];
        res.on("data", (part: Buffer) => parts.push(part));
        res.on("end", () => {
          const body = Buffer.concat(parts);
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body, text: body.toString("utf8") });
        });
      });
      asked.on("error", reject);
      asked.end(["POST", "PUT", "PATCH"].includes(method) ? "x=1" : undefined);
    });
  }

  test("signed-out visitors return through sign-in for Boot, Releases and Builds", async () => {
    for (const path of ["/boot", "/releases", "/builds"]) {
      const answer = await send("GET", path);
      const redirect = answer.headers.location ?? new JSDOM(answer.text).window.document.querySelector('meta[http-equiv="refresh"]')?.getAttribute("content");
      expect(redirect, path).toContain("/sign-in?return=" + encodeURIComponent(path));
    }
  });

  test("Performance and candidates answer from labd before missing pages stream", async () => {
    for (const [path, title] of [["/performance", "Performance"], ["/candidates", "Candidate sets"]]) {
      const answer = await send("GET", path);
      expect(answer.status).toBe(200);
      expect(new JSDOM(answer.text).window.document.querySelector("h1")?.textContent).toBe(title);
    }
    for (const path of ["/performance?set=absent", "/performance/missing/1c-1g", "/candidates/missing"]) {
      expect((await send("GET", path)).status, path).toBe(404);
    }
    expect((await send("GET", "/relay/api/v1/performance.json")).status).toBe(200);
  });

  test("renders Status from labd for a signed-out viewer, with no pass sent", async () => {
    sent = "";
    const page = await send("GET", "/status", { "CF-Connecting-IP": "203.0.113.8" });
    expect(page.status).toBe(200);
    expectEveryScriptToCarryTheNonce(page);
    const { document } = new JSDOM(page.text).window;
    expect(document.querySelector("h1")?.textContent).toBe("Status");
    const parts = [...document.querySelectorAll("dt")].map((dt) => dt.textContent);
    expect(parts).toContain("Server");
    expect(document.body.textContent).toMatch(/up since .*, release dev/);
    // The shell and Status render concurrently. Each asks labd once.
    expect(sent.match(/^GET [^\r]+/gm)?.sort()).toEqual(["GET /api/me HTTP/1.1", "GET /api/status HTTP/1.1"]);
    expect(document.querySelector('nav[aria-label="Sections"]')?.textContent).toBe(
      "HomeResultsPerformanceBuilds & ReleasesPeople & AccessStatus",
    );
    expect(sent.toLowerCase()).toContain("x-lab-client-ip: 203.0.113.8\r\n");
    expect(sent.toLowerCase()).not.toContain("x-lab-web-pass");
  });

  test("relays a read the contract marks for it, as labd answers it, private and kept by nobody", async () => {
    sent = "";
    const read = await send("GET", "/relay/api/devices");
    // Signed out, labd refuses it, as it would a browser with no credential.
    expect(read.status).toBe(401);
    expect(read.headers["cache-control"]).toBe("private, no-store");
    expect(read.headers["content-security-policy"]).toBe("sandbox; default-src 'none'; frame-ancestors 'none'");
    expect(sent).toMatch(/^GET \/api\/devices HTTP\/1\.1\r\n/);
  });

  test("relays no route outside the contract's list, and no method but GET", async () => {
    sent = "";
    expect((await send("GET", "/relay/api/people")).status).toBe(404);
    expect((await send("GET", "/relay/api/status")).status).toBe(404);
    expect((await send("GET", "/relay/healthz")).status).toBe(404);
    // The relay itself is no page: it is answered as any path with none is, under the page's policy.
    const bare = await send("GET", "/relay");
    expect(bare.status).toBe(404);
    expectEveryScriptToCarryTheNonce(bare);
    const lab = { origin: "https://lab.omarchy-mac.org" };
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect((await send(method, "/relay/api/devices", lab)).status, method).toBe(405);
    }
    for (const method of ["HEAD", "OPTIONS"]) expect((await send(method, "/relay/api/devices")).status, method).toBe(405);
    expect(sent).toBe("");
  });

  test("refuses a cross-site post to a server action or a writing route", async () => {
    const crossSite: Record<string, string>[] = [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }, {}];
    for (const path of ["/status", "/relay/api/devices", "/"]) {
      for (const cross of crossSite) {
        const answer = await send("POST", path, { "Next-Action": "0123456789abcdef", ...cross });
        expect(answer.status, `${path} ${JSON.stringify(cross)}`).toBe(403);
        expect(answer.text).toMatch(/only from a page of the Lab address/);
      }
    }
  });

  test("puts nothing of the pass's signer in what a browser is sent", () => {
    for (const file of readdirSync(join(web, ".next", "static"), { recursive: true, encoding: "utf8" })) {
      const path = join(web, ".next", "static", file);
      if (!statSync(path).isFile()) continue;
      const text = readFileSync(path, "utf8").toLowerCase();
      expect(text, file).not.toContain("x-lab-web-pass");
      expect(text, file).not.toContain("lab-web-pass+jwt");
    }
  });
});
