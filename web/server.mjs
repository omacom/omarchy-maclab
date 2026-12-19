// The web's server: Next's request handler behind Node's own HTTP server, on a
// Unix socket (the mini) or on a loopback port (a look at a build).
//
//   node server.mjs --socket PATH
//   node server.mjs --port N
//
// It serves the build in .next beside it as that build was made. The path the
// web is served under is the build's (LAB_WEB_BASE_PATH when it was built) and
// never a setting of the server.

import { chmodSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

const usage = "usage: node server.mjs (--socket PATH | --port N)";

function fail(message, status = 1) {
  console.error(`web: ${message}`);
  process.exit(status);
}

// Where to listen: a socket's path or a port's number.
function asked() {
  let values;
  try {
    ({ values } = parseArgs({ options: { socket: { type: "string" }, port: { type: "string" } } }));
  } catch {
    fail(usage, 2);
  }
  const { socket, port } = values;
  if (socket && port === undefined) return socket;
  if (!socket && /^\d+$/.test(port ?? "") && Number(port) < 65536) return Number(port);
  fail(usage, 2);
}

// A socket nobody answers on was left by a server that died, and goes. One
// that answers is its server's, and anything else at the path stays.
async function clear(path) {
  let there;
  try {
    there = lstatSync(path);
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  if (!there.isSocket()) throw new Error(`${path}: something that is not a socket is there`);
  const answered = await new Promise((resolve) => {
    const probe = connect(path);
    probe.once("connect", () => {
      resolve(true);
      probe.destroy();
    });
    probe.once("error", () => resolve(false));
    probe.setTimeout(1000, () => {
      resolve(false);
      probe.destroy();
    });
  });
  if (answered) throw new Error(`${path}: another server is serving on it`);
  unlinkSync(path);
}

function listen(server, ...at) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(...at, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

// The socket is for its owner and its group alone, and is never at its path
// open wider: it is bound in a folder beside the path that only its owner can
// enter, given its mode there and moved to the path. The umask would do it in
// one step, but the umask is the whole process's, and whatever else makes a
// file at that moment gets it too. labd makes its own socket the same way.
async function listenOnSocket(server, path) {
  await clear(path);
  const born = mkdtempSync(join(dirname(path), ".s"));
  try {
    const first = join(born, "s");
    await listen(server, first);
    chmodSync(first, 0o660);
    renameSync(first, path);
  } finally {
    rmSync(born, { recursive: true, force: true });
  }
}

const where = asked();
const dir = import.meta.dirname;

process.env.NODE_ENV = "production";
process.env.NEXT_TELEMETRY_DISABLED = "1";

// Next would read next.config.ts and the environment again here. The build
// wrote down the configuration it was made with, and Next is handed that one,
// the way the server Next writes for its standalone output hands it over.
let built;
try {
  built = JSON.parse(readFileSync(join(dir, ".next", "required-server-files.json"), "utf8"));
} catch (err) {
  fail(`no build to serve in ${join(dir, ".next")}: ${err.message}`);
}
process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(built.config);

try {
  const { default: next } = await import("next");
  const app = next({ dev: false, dir });
  await app.prepare();
  const handle = app.getRequestHandler();
  const server = createServer((req, res) => handle(req, res));
  // cloudflared drops an idle connection to its origin after 90 s
  // (deploy/cloudflared.yml). The server keeps its side open for 2 minutes,
  // as labd does, so that it never closes one cloudflared is about to use.
  server.keepAliveTimeout = 120_000;

  if (typeof where === "string") {
    await listenOnSocket(server, where);
    console.log(`web: listening on ${where}`);
  } else {
    await listen(server, where, "127.0.0.1");
    console.log(`web: listening on http://127.0.0.1:${server.address().port}`);
  }
  server.on("error", (err) => fail(err.message));

  // A stop takes no new connection and ends once every answer on its way is
  // given: a connection closes when it has nothing more to carry. What has
  // not ended 5 s after the signal is cut, so that a stop always ends.
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      // Node would remove the socket from where it was bound, not from where it is.
      if (typeof where === "string") rmSync(where, { force: true });
      server.close(() => process.exit(0));
      setInterval(() => server.closeIdleConnections(), 100);
      setTimeout(() => process.exit(0), 5000);
    });
  }
} catch (err) {
  fail(err.message);
}
