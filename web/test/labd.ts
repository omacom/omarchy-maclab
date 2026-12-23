// A real labd for the web's tests, built from this checkout and started on
// this machine: its loopback port, and the web's socket, which the web calls
// it on. It knows one person, the Admin with GitHub account 1, and takes the
// Web passes the key it is given signs.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as httpServer, request } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as after } from "node:timers/promises";

// Pages' tests bundle this file for jsdom, which refuses a static import.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const repo = join(import.meta.dirname, "..", "..");

export const admin = { account: 1, handle: "ada" };

type ResetFault = "same boot" | "peer restarted";

export type Labd = {
  // The web's socket.
  socket: string;
  // The web's key: PKCS #8 PEM, in a file for the web's user alone.
  keyFile: string;
  said: () => string;
  resets: () => number;
  proofs: () => number;
  lendCode: () => Promise<{ code: string; state: () => Promise<string> }>;
  checkIn: (wait?: boolean) => Promise<boolean>;
  beforeReset: (fault?: ResetFault) => Promise<void>;
  afterReset: <T>(answer: Promise<T>) => Promise<T>;
  macSignIn: () => Promise<{ path: string; answer: () => Promise<void>; state: () => Promise<string> }>;
  queueBuild: () => Promise<string>;
  crash: () => void;
  stop: () => Promise<void>;
};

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

// An answer of labd's on a socket, as the web would ask it.
export function ask(
  socket: string,
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: socket, path, method, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.once("error", reject);
    req.end();
  });
}

export async function startLabd(seed?: (data: string, ready: boolean) => void, cable?: string, lending = false, pages = false, bootTimeout?: string): Promise<Labd> {
  // A short path: a socket's path holds about a hundred bytes.
  const dir = mkdtempSync("/tmp/lab-labd-");
  const bin = join(dir, "labd");
  execFileSync("go", ["build", "-o", bin, "./cmd/labd"], { cwd: repo, stdio: "pipe" });

  const pair = generateKeyPairSync("ed25519");
  const keyFile = join(dir, "pass.key");
  writeFileSync(keyFile, pair.privateKey.export({ type: "pkcs8", format: "pem" }));
  chmodSync(keyFile, 0o600);
  const pubFile = join(dir, "web-pass.pub");
  writeFileSync(pubFile, pair.publicKey.export({ type: "spki", format: "pem" }));
  chmodSync(pubFile, 0o600);

  mkdirSync(join(dir, "web"), { mode: 0o750 });
  mkdirSync(join(dir, "sign-in"));
  writeFileSync(join(dir, "sign-in", "admins"), `${admin.account}\n`);
  const data = join(dir, "data");
  const socket = join(dir, "web", "labd.sock");
  const port = await freePort();

  if (seed) {
    mkdirSync(data, { mode: 0o700 });
    writeFileSync(join(data, "labd.db"), "");
    execFileSync(bin, ["break-glass", `--data=${data}`, `--account-id=${admin.account}`, admin.handle], { stdio: "pipe" });
    seed(data, false);
  }
  const peers: { secret: string; boot_id: string; kernel: string }[] = [];
  const heartbeat = { boot_id: randomBytes(16).toString("hex"), kernel: "stable", facts: { preflight_ok: true } };
  const agent = randomBytes(32).toString("hex");
  if (lending) {
    const db = new DatabaseSync(join(data, "labd.db"));
    try {
      const seeded = db.prepare(`SELECT id, data FROM devices
        WHERE json_extract(data, '$.kind')='lab-owned' AND json_extract(data, '$.last_seen') IS NOT NULL`);
      for (const row of seeded.all()) {
        const mac = JSON.parse(String(row.data));
        const secret = randomBytes(32).toString("hex");
        mac.boot_id ||= randomBytes(16).toString("hex");
        peers.push({ secret, boot_id: mac.boot_id, kernel: mac.kernel });
        db.prepare("UPDATE devices SET secret_hash=?, data=? WHERE id=?").run(
          createHash("sha256").update(secret).digest("hex"), JSON.stringify(mac), row.id,
        );
      }
      db.prepare("INSERT INTO devices(id,name,secret_hash,data) VALUES('study-pro','study-pro',?,?)").run(
        createHash("sha256").update(agent).digest("hex"),
        JSON.stringify({ id: "study-pro", name: "study-pro", kind: "lab-owned", state: "ready",
          known_good: "stable", ...heartbeat }),
      );
    } finally {
      db.close();
    }
    execFileSync("go", ["build", "-o", join(dir, "lab-agent-linux-arm64"), "./cmd/lab-agent"], {
      cwd: repo, stdio: "pipe", env: { ...process.env, GOOS: "linux", GOARCH: "arm64", CGO_ENABLED: "0" },
    });
  }
  // A named simulated port and, for lending, an unnamed one.
  const controller: string[] = [];
  let resets = 0;
  let proofs = 0;
  let resetFault: ResetFault | undefined;
  // As oobd answers: the first request takes a turn and resets nothing, the
  // second spends it, once, on the same port.
  let turn: { rid: string; id: string } | undefined;
  const ports = httpServer((req, res) => {
    if (lending && req.url === "/users/edith") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ id: 1010, login: "edith" }));
      return;
    }
    const status = req.url?.match(/^\/v1\/ports\/([012])\/status(?:\?|$)/);
    if (req.method === "GET" && status) {
      const rid = Number(status[1]);
      res.end(JSON.stringify(rid === 1 || (lending && rid === 0)
        ? { rid, name: rid === 1 ? cable : "", connected: true, product_id: 29448, plug_count: 1 }
        : { rid, connected: false }));
      return;
    }
    const ask = req.url?.match(/^\/v2\/ports\/([01])\/(?:reset|send\/([A-Z2-7]+))$/);
    if (req.method !== "POST" || !ask || (ask[1] === "0" && !lending)) {
      res.writeHead(404).end();
    } else if (!ask[2]) {
      turn = { rid: ask[1], id: randomBytes(13).toString("hex").toUpperCase().replace(/[0189]/g, "Z") };
      res.end(turn.id);
    } else if (turn?.rid !== ask[1] || turn.id !== ask[2]) {
      res.writeHead(410).end();
    } else if (ask[1] === "1") {
      turn = undefined;
      resets++;
      res.end("{}");
    } else {
      turn = undefined;
      if (resetFault !== "same boot") heartbeat.boot_id = randomBytes(16).toString("hex");
      if (resetFault === "peer restarted") peers[0].boot_id = randomBytes(16).toString("hex");
      resetFault = undefined;
      proofs++;
      res.end("{}");
    }
  });
  if (cable) {
    const file = join(dir, "oobd.token");
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      ports.once("error", reject);
      ports.listen(0, "127.0.0.1", resolve);
    });
    const address = ports.address();
    if (!address || typeof address === "string") throw Error("No controller port");
    controller.push(`--oobd=http://127.0.0.1:${address.port}`, `--oobd-token-file=${file}`);
  }
  if (lending) {
    const address = ports.address();
    if (!address || typeof address === "string") throw Error("No local lookup service");
    for (const name of ["github-client-id", "github-client-secret"])
      writeFileSync(join(dir, "sign-in", name), randomBytes(16).toString("hex"), { mode: 0o600 });
    const key = join(dir, "machine-key");
    writeFileSync(key, randomBytes(64).toString("hex"), { mode: 0o600 });
    controller.push(`--github-url=http://127.0.0.1:${address.port}`, `--machine-id-key=${key}`);
  }
  let said = "";
  const child: ChildProcess = spawn(
    bin,
    [
      `--listen=127.0.0.1:${port}`,
      `--web-socket=${socket}`,
      `--web-pass-keys=${pubFile}`,
      "--public-url=https://lab.omarchy-mac.org",
      `--data=${data}`,
      `--sign-in=${join(dir, "sign-in")}`,
      `--pages=${pages}`,
      "--agent-rollout=false",
      ...(bootTimeout ? [`--boot-timeout=${bootTimeout}`] : []),
      ...controller,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout?.on("data", (d) => (said += d));
  child.stderr?.on("data", (d) => (said += d));
  const ended = new Promise<void>((resolve) => child.once("close", () => resolve()));

  const stop = async () => {
    child.kill("SIGTERM");
    await ended;
    if (ports.listening) await new Promise(resolve => ports.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  };
  for (let i = 0; ; i++) {
    if (existsSync(socket) && (await ask(socket, "/healthz").catch(() => undefined))?.status === 200) break;
    if (child.exitCode !== null || i > 300) {
      await stop();
      throw new Error(`labd did not start:\n${said}`);
    }
    await after(100);
  }
  const token = execFileSync(bin, ["break-glass", `--data=${data}`, `--account-id=${admin.account}`, admin.handle], { stdio: "pipe" }).toString().trim();
  // A queued package with no Builder: labd publishes a build, nothing runs.
  async function queueBuild() {
    const post = async (path: string, body: string) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/${path}`, {
        method: "POST", headers: { Authorization: `Bearer ${token}` }, body,
      });
      if (!res.ok) throw new Error(`${path} refused: ${res.status}`);
      return res.json();
    };
    const { sha256 } = await post("artifacts", "a test recipe");
    const { id } = await post("builds", JSON.stringify({ recipe: sha256, force: true }));
    return id;
  }
  if (seed) {
    try { seed(data, true); } catch (e) { await stop(); throw e; }
  }
  // Each code belongs to a fresh simulated Mac. Its proof stays on loopback.
  async function lendCode() {
    const mac = simulatedMac(dir);
    const url = `http://127.0.0.1:${port}/api/lend/`;
    const start = await fetch(url + "start", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ compatible: ["apple,j314s"], portable: true, machine_public_key: mac.publicKey }),
    });
    if (!start.ok) throw Error("Lend start refused: " + start.status);
    const { challenge, id, code } = await start.json();
    const proof = await fetch(url + "session/proof", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + id },
      body: JSON.stringify(mac.sign("omarchy-mac-lab-sign-in", challenge)),
    });
    await proof.body?.cancel();
    if (!proof.ok) throw Error("Lend proof refused: " + proof.status);
    return { code, state: () => state("/api/lend/session?wait=0", id) };
  }
  async function local(path: string, bearer: string, body?: object) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error("Local labd refused the simulated Mac: " + response.status);
    return response.json();
  }
  async function state(path: string, bearer: string): Promise<string> {
    return (await local(path, bearer)).state;
  }
  async function pollAgent(wait: number) {
    const reply = await local("/api/agent/checkin?wait_ms=" + wait, agent, heartbeat);
    // An unanswered idle clean-up holds the Mac's job loop.
    const cleanup = reply.commands?.find((c: { kind: string }) => c.kind === "cleanup");
    if (cleanup) await local("/api/agent/report", agent, { results: [{ id: cleanup.id, ok: true }] });
    return { commands: reply.commands, cleaned: Boolean(cleanup) };
  }
  async function checkIn(wait = false) {
    return (await pollAgent(wait ? 2000 : 0)).cleaned;
  }
  async function checkInPeers() {
    for (const { secret, boot_id, kernel } of peers)
      await local("/api/agent/checkin", secret, { boot_id, kernel });
  }
  async function beforeReset(fault?: ResetFault) {
    await checkIn();
    await checkInPeers();
    resetFault = fault;
  }
  async function afterReset<T>(answer: Promise<T>): Promise<T> {
    await checkIn();
    // labd starts listening for the other Macs only once it sees study-pro return.
    const done = answer.then(() => true);
    do {
      await checkInPeers();
    } while (!(await Promise.race([done, after(100, false)])));
    return answer;
  }
  async function macSignIn() {
    await checkIn();
    const route = "/api/devices/study-pro/sign-in";
    const { id } = await local(route, token, {});
    const mac = simulatedMac(dir);
    async function answer() {
      for (let i = 0; i < 20; i++) {
        const reply = await pollAgent(500);
        const command = reply.commands?.find((c: { kind: string }) => c.kind === "sign_in");
        if (!command) continue;
        const output = mac.sign("omarchy-mac-lab-sign-in", command.args.challenge);
        await local("/api/agent/report", agent, { results: [{ id: command.id, ok: true, output }] });
        return;
      }
      throw Error("The simulated Mac received no sign-in challenge");
    }
    return { path: "/sign-in/mac/" + id, answer, state: () => state(route + "/" + id + "?wait=0", token) };
  }
  return { socket, keyFile, lendCode, checkIn, beforeReset, afterReset, macSignIn, resets: () => resets, proofs: () => proofs, said: () => said, stop, queueBuild, crash: () => { child.kill("SIGKILL"); } };
}

export function simulatedMac(dir: string) {
  const key = join(mkdtempSync(join(dir, "machine-")), "machine");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", key]);
  const publicKey = readFileSync(key + ".pub", "utf8").trim();
  function sign(namespace: string, input: string) {
    const signature = execFileSync("ssh-keygen", ["-Y", "sign", "-q", "-f", key, "-n", namespace],
      { input, encoding: "utf8" });
    return { public_key: publicKey, signature: signature.trim() };
  }
  return { publicKey, sign };
}
