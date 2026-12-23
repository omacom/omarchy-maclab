// The web's server: Next's request handler behind Node's own HTTP server, on a
// Unix socket (the mini) or on a loopback port (a look at a build).
//
//   node server.mjs --socket PATH
//   node server.mjs --port N
//
// It serves the build in .next beside it as that build was made. The path the
// web is served under is the build's (LAB_WEB_BASE_PATH when it was built) and
// never a setting of the server.
//
// Beside a socket at PATH the server keeps a folder for its user alone,
// PATH.turns, where the same socket has a second name, the number of its
// start. The folder and that name stay when the server stops: see
// listenOnSocket.

import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import { createServer } from "node:http";
import { connect, Server as NetServer } from "node:net";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

const usage = "usage: node server.mjs (--socket PATH | --port N)";

// The longest path a socket can have, as Node documents it: sizeof(sun_path)
// less one. A longer one is refused, or, by Node 22, cut short, so that
// another path is asked or bound.
const longest = process.platform === "linux" ? 107 : 103;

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

// A socket is looked at and has a name taken away in ways that leave Node's
// module loader alone: lstat as big integers, and unlink, not rm. In Node 22
// an ordinary lstat of a socket, which rm makes too, leaves the loader unable
// to find a module's real path until the next lstat of something else, and
// Next then loads its own files from where they cannot find what they need.
const look = (path) => lstatSync(path, { bigint: true });

function unlink(path) {
  try {
    unlinkSync(path);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
}

// What a connection to the socket at `at` finds: "answered", or why not. A
// socket that a server which died left refuses (ECONNREFUSED). With an alias,
// a free name as long as the one the server binds, the socket is asked by a
// second name there: a turn's name can be longer than a socket's path can be.
async function ask(at, alias) {
  if (alias) {
    try {
      linkSync(at, alias);
    } catch (err) {
      return err.code;
    }
  }
  try {
    return await new Promise((resolve) => {
      // As a path: a name that is a number would be taken for a port.
      const probe = connect({ path: alias ?? at });
      probe.once("connect", () => {
        resolve("answered");
        probe.destroy();
      });
      probe.once("error", (err) => resolve(err.code));
      probe.setTimeout(1000, () => {
        resolve("no answer");
        probe.destroy();
      });
    });
  } finally {
    if (alias) unlink(alias);
  }
}

// Fails unless nobody can be serving on the socket at `at`, which is `path`
// or one of its turns. Nothing is there, or a socket that refuses a
// connection, which a server that died left: nobody is. A socket that answers
// is its server's; one that cannot be asked, and anything else, is left too.
// On macOS a socket whose queue of connections not yet taken is full refuses
// too, so a server hung that long is taken for dead by a second one started
// on its path. The mini starts no second one: launchd runs one of each job,
// and each job has its own path.
async function unserved(at, path = at, alias) {
  let there;
  try {
    there = look(at);
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  if (!there.isSocket()) throw new Error(`${at}: something that is not a socket is there`);
  const found = await ask(at, alias);
  if (found === "answered") throw new Error(`${path}: another server is serving on it`);
  // ENOENT: it went in the meantime.
  if (found !== "ECONNREFUSED" && found !== "ENOENT") {
    throw new Error(`${path}: cannot tell whether a server is serving on it: ${found}`);
  }
}

// The folder of the turns taken on a path, which the first server on it
// makes, for its user alone. Only the servers on the path write in it: a
// folder that another user owns, or that anyone else may enter, is left.
function turnsOf(path) {
  const folder = `${path}.turns`;
  try {
    mkdirSync(folder, { mode: 0o700 });
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
  const there = look(folder);
  if (!there.isDirectory()) throw new Error(`${folder}: something that is not a folder is there`);
  if (there.uid !== BigInt(process.getuid()) || (there.mode & 0o777n) !== 0o700n) {
    throw new Error(`${folder}: a folder that is not this user's alone is there`);
  }
  return folder;
}

// Takes away the name of an earlier turn whose server has ended: a socket
// that refuses a connection, and is still the same socket. Anything else
// stays, and the server says so.
async function forget(at, alias) {
  let there;
  try {
    there = look(at);
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  const found = there.isSocket() ? await ask(at, alias) : "not a socket";
  if (found === "ECONNREFUSED" && stillAt(at, there)) unlink(at);
  else if (found !== "ENOENT") console.error(`web: ${at}: left there: not a socket whose server has ended`);
}

// The turns taken, lowest first: turn 3 is the socket at PATH.turns/3.
function turns(folder) {
  return readdirSync(folder)
    .filter((name) => /^[1-9][0-9]*$/.test(name))
    .map(Number)
    .sort((a, b) => a - b);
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
// enter, as labd's is, and given its mode there. The umask would do it in one
// step, but the umask is the whole process's, and whatever else makes a file
// at that moment gets it too.
//
// Of the servers started on one path, one has it at a time. A start is a
// turn: the socket gets a second name, PATH.turns/N, with N one more than the
// last turn. Only one server can make a name, and a server makes its own only
// when the last turn's socket refuses a connection: a server that lives is
// never followed. The server whose turn is the last then takes the path, and
// one that finds a later turn taken gives its own up. So two servers that
// find the same dead socket cannot both replace it, and neither replaces a
// living server's. The last turn's name stays when its server ends, so that
// no turn is taken twice, until the next server has the path. In the folder
// only the names of sockets whose servers have ended are taken away, and
// nothing outside it is touched but the path.
//
// Resolves with what tells this server's socket from any other.
async function listenOnSocket(server, path) {
  // Of the sockets' paths the server binds or asks, the longest is the path
  // or the name it binds at, in a folder mkdtemp makes beside the path: the
  // sockets of turns are asked by a name as long as that one.
  const need = Math.max(Buffer.byteLength(path), Buffer.byteLength(join(dirname(path), ".sXXXXXX", "s")));
  if (need > longest) {
    throw new Error(`${path}: too long: a socket's path holds ${longest} bytes, and serving on this one takes ${need}`);
  }
  await unserved(path);
  const folder = turnsOf(path);
  const born = mkdtempSync(join(dirname(path), ".s"));
  const first = join(born, "s");
  const alias = join(born, "t");
  try {
    await listen(server, first);
    chmodSync(first, 0o660);
    const made = look(first);

    const last = turns(folder).at(-1) ?? 0;
    if (last) await unserved(join(folder, String(last)), path, alias);
    const turn = join(folder, String(last + 1));
    try {
      linkSync(first, turn);
    } catch (err) {
      if (err.code === "EEXIST") throw new Error(`${path}: another server is serving on it`);
      throw err;
    }
    // A server that was slow to take its turn finds a later one taken.
    const taken = turns(folder);
    if (taken.at(-1) !== last + 1) {
      unlink(turn);
      throw new Error(`${path}: another server is serving on it`);
    }
    renameSync(first, path);
    for (const earlier of taken.slice(0, -1)) await forget(join(folder, String(earlier)), alias);
    return made;
  } finally {
    unlink(first);
    rmdirSync(born);
  }
}

// Whether a socket, as it was looked at, is still the one at the path.
function stillAt(path, made) {
  try {
    const there = look(path);
    return there.dev === made.dev && there.ino === made.ino;
  } catch {
    return false;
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

  // What every open connection has still to carry: the answers asked for on
  // it and not yet given. Once a stop has begun, a connection that has none
  // left closes.
  const carrying = new Map();
  const live = new Set();
  let stopping = false;
  const settle = (connection) => {
    if (stopping && carrying.get(connection) === 0) connection.destroySoon();
  };
  const server = createServer((req, res) => {
    const connection = req.socket;
    carrying.set(connection, (carrying.get(connection) ?? 0) + 1);
    // An answer is given once the last of it is with the kernel.
    res.once("close", () => {
      if (!carrying.has(connection)) return;
      carrying.set(connection, carrying.get(connection) - 1);
      settle(connection);
    });
    // Retire preview links before the framework normalizes slashes. Keep
    // the raw path and query after a fixed origin, even for a // suffix.
    if (
      !built.config.basePath &&
      (req.method === "GET" || req.method === "HEAD") &&
      /^lab\.omarchy-mac\.org\.?(?::\d+)?$/i.test(req.headers.host ?? "") &&
      /^\/next(?:[/?]|$)/.test(req.url)
    ) {
      const rest = req.url.slice("/next".length);
      res.writeHead(307, {
        Location: "https://lab.omarchy-mac.org" + (rest.startsWith("/") ? rest : "/" + rest),
        "Cache-Control": "private, no-store",
      });
      return res.end();
    }
    // Even a small comment must reach the browser as soon as labd flushes it.
    if (req.url?.split("?", 1)[0] === `${built.config.basePath}/live`) {
      if (stopping) return res.destroy();
      delete req.headers["accept-encoding"];
      live.add(res);
      res.once("close", () => live.delete(res));
      res.setTimeout(45_000, () => res.destroy());
    }
    handle(req, res);
  });
  server.on("connection", (connection) => {
    carrying.set(connection, 0);
    connection.once("close", () => carrying.delete(connection));
    settle(connection);
  });
  // cloudflared drops an idle connection to its origin after 90 s
  // (deploy/cloudflared.yml). The server keeps its side open for 2 minutes,
  // as labd does, so that it never closes one cloudflared is about to use.
  server.keepAliveTimeout = 120_000;

  let socket;
  if (typeof where === "string") socket = await listenOnSocket(server, where);
  else await listen(server, where, "127.0.0.1");
  server.on("error", (err) => fail(err.message));

  // A stop takes no new connection and ends once every answer on its way is
  // given, or 5 s after the signal, so that a stop always ends. The listener
  // is closed as a plain server's is, not as Node closes an HTTP server:
  // that also closes a connection whose answer is ended and not yet all
  // sent, which cuts what a slow reader has still to take.
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      // Node would remove the socket from where it was bound, not from where
      // it is. It goes only while it is this server's: another's stays.
      if (socket && stillAt(where, socket)) unlink(where);
      stopping = true;
      NetServer.prototype.close.call(server, () => process.exit(0));
      for (const res of live) res.destroy();
      for (const connection of carrying.keys()) settle(connection);
      setTimeout(() => fail("stopped with connections still open"), 5000);
    });
  }
  // Said only once a signal stops the server as above rather than killing
  // it, so that whoever reads it may stop the server at once.
  console.log(`web: listening on ${socket ? where : `http://127.0.0.1:${server.address().port}`}`);
} catch (err) {
  fail(err.message);
}
