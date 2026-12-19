// The built app, asked over the Unix socket its own server listens on: what a
// browser would get, and nothing of how the pages are made. Each group makes
// its own build in .next, the root one last, so that the tests leave behind
// what `pnpm build` makes.

import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { type IncomingHttpHeaders, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as after } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from "vitest";

const web = join(import.meta.dirname, "..");
const minute = 60_000;

// What a child of the tests runs with: this environment, without the NODE_ENV
// vitest sets and without a base path of whoever runs the tests.
function environment(extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
  delete env.NODE_ENV;
  delete env.LAB_WEB_BASE_PATH;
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

function run(args: string[], extra: Record<string, string> = {}): Running {
  const child: ChildProcess = spawn(process.execPath, args, {
    cwd: web,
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
function serveForTest(...args: string[]) {
  const server = serve(...args);
  onTestFinished(async () => {
    await server.stop("SIGKILL");
  });
  return server;
}

type Answer = { status: number; headers: IncomingHttpHeaders; body: Buffer; text: string };

function get(socketPath: string, path: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const asked = request({ socketPath, path, headers: { host: "lab.test" } }, (res) => {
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

// A connection that asks for the page and holds its request open: the last
// byte of the request stays unsent until `finish`. Resolves once the server
// has given its whole answer, which it does without waiting for that byte.
async function heldOpen(socketPath: string) {
  const socket = connect(socketPath);
  onTestFinished(() => void socket.destroy());
  let heard = "";
  socket.on("data", (data: Buffer) => (heard += data));
  socket.on("error", () => {});
  socket.write("GET / HTTP/1.1\r\nhost: lab.test\r\ncontent-length: 1\r\n\r\n");
  await vi.waitFor(() => expect(heard).toContain("\r\n0\r\n\r\n"), { timeout: minute / 2 });
  expect(heard).toMatch(/^HTTP\/1\.1 200 /);
  return { finish: () => socket.write("x") };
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
    dir = mkdtempSync(join(tmpdir(), "lab-web-"));
    socket = join(dir, "web.sock");
    // Nothing tells the server the base path: it is the build's.
    server = serve("--socket", socket);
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
    expect(built.status).toBe(404);
    expectEveryScriptToCarryTheNonce(built);
  });

  test("serves nothing at the root", async () => {
    expect((await get(socket, "/")).status).toBe(404);
    const [stylesheet = ""] = (await fetched(socket, await get(socket, "/next"))).stylesheets;
    expect((await get(socket, stylesheet)).status).toBe(200);
    expect((await get(socket, stylesheet.replace(/^\/next/, ""))).status).toBe(404);
  });
});

describe("the web, built and served on a Unix socket", { timeout: minute }, () => {
  let dir: string;
  let socket: string;
  let server: Running;
  let page: Answer;

  beforeAll(async () => {
    await build("");
    dir = mkdtempSync(join(tmpdir(), "lab-web-"));
    socket = join(dir, "web.sock");
    server = serve("--socket", socket);
    await server.listening;
    page = await get(socket, "/");
  }, 10 * minute);

  afterAll(async () => {
    await server?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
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

    const again = await get(socket, "/");
    expectEveryScriptToCarryTheNonce(again);
    expect(nonceOf(again)).not.toBe(nonceOf(page));
  });

  test("gives a path with no page the policy too", async () => {
    const missing = await get(socket, "/no-such-page");
    expect(missing.status).toBe(404);
    expectEveryScriptToCarryTheNonce(missing);
  });

  test("gives nobody the error document Next builds ahead", async () => {
    // Next makes its page for a failure of the server once, when the app is
    // built, so that one carries no nonce. Its path answers as any with no page.
    const built = await get(socket, "/_global-error");
    expect(built.status).toBe(404);
    expectEveryScriptToCarryTheNonce(built);
    expect(built.text).toContain("Not found");
  });

  test("sets no cookie for a signed-out viewer", async () => {
    const { all } = await fetched(socket, page);
    for (const path of ["/", "/no-such-page", ...all]) {
      const answer = await get(socket, path);
      expect(answer.headers["set-cookie"], path).toBeUndefined();
    }
  });

  test("makes its socket for its owner and its group alone, and leaves nothing beside it", () => {
    expect(statSync(socket).mode & 0o777).toBe(0o660);
    expect(readdirSync(dir).filter((name) => !name.endsWith(".sock"))).toEqual([]);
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
    const at = join(dir, "raced.sock");
    const pair = [serveForTest("--socket", at), serveForTest("--socket", at)];
    const started = await Promise.allSettled(pair.map((server) => server.listening));
    expect(started.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);

    const lost = pair[started.findIndex(({ status }) => status === "rejected")];
    expect(await lost.ended).toBe(1);
    expect(lost.said()).toContain("another server is serving on it");
    expect((await get(at, "/")).status).toBe(200);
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

  test("leaves a socket it cannot tell is dead", async ({ skip }) => {
    // Root is let into any socket, so nothing is in doubt for it.
    if (process.getuid?.() === 0) skip();
    const at = join(dir, "shut.sock");
    const first = serveForTest("--socket", at);
    await first.listening;
    chmodSync(at, 0o000);

    const second = serveForTest("--socket", at);
    expect(await Promise.race([second.ended, second.listening.catch(() => second.ended)])).toBe(1);
    expect(second.said()).toContain("cannot tell whether a server is serving on it");

    chmodSync(at, 0o660);
    expect((await get(at, "/")).status).toBe(200);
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

  test("stops as soon as the answers on their way are given", async () => {
    const at = join(dir, "busy.sock");
    const busy = serveForTest("--socket", at);
    await busy.listening;
    const held = await heldOpen(at);

    void busy.stop();
    await vi.waitFor(() => expect(existsSync(at)).toBe(false), { timeout: minute / 2 });
    held.finish();

    // Well inside the time a stop gives an answer that does not come.
    expect(await Promise.race([busy.ended, after(4000, "still running")])).toBe(0);
  });

  test("does not wait for a request that never ends", async () => {
    const at = join(dir, "held.sock");
    const kept = serveForTest("--socket", at);
    await kept.listening;
    await heldOpen(at);

    void kept.stop();
    await vi.waitFor(() => expect(existsSync(at)).toBe(false), { timeout: minute / 2 });

    expect(await Promise.race([kept.ended, after(minute / 2, "still running")])).toBe(0);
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
});
