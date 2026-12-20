import { generateKeyPairSync, type KeyObject, verify } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { type FakeLabd, fakeLabd } from "../../test/fake-labd";
import { type Answer, callLabd, clientIP, refusalOf, targetOf } from "./client";
import { forgetKey } from "./pass";
import { signedOut, type Viewer } from "./viewer";

let labd: FakeLabd;
let dir: string;
let publicKey: KeyObject;
const person: Viewer = { signedIn: true, account: 42, session: "s-42", sessionBegan: new Date() };

beforeAll(async () => {
  labd = await fakeLabd();
  dir = mkdtempSync(join(tmpdir(), "client-"));
  const pair = generateKeyPairSync("ed25519");
  publicKey = pair.publicKey;
  const keyFile = join(dir, "pass.key");
  writeFileSync(keyFile, pair.privateKey.export({ type: "pkcs8", format: "pem" }));
  chmodSync(keyFile, 0o600);
  process.env.LAB_WEB_LABD_SOCKET = labd.socket;
  process.env.LAB_WEB_PASS_KEY = keyFile;
  forgetKey();
});

afterAll(async () => {
  delete process.env.LAB_WEB_LABD_SOCKET;
  delete process.env.LAB_WEB_PASS_KEY;
  forgetKey();
  await labd.stop();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  labd.seen.length = 0;
});

const claimsOf = (pass: string) => JSON.parse(Buffer.from(pass.split(".")[1], "base64url").toString());

test("a signed-out viewer's call carries no pass", async () => {
  const called = await callLabd(signedOut, "GET /api/status", {});
  expect(called).toEqual({ ok: true, status: 200, data: { looked: "", parts: [] } });
  expect(labd.seen).toHaveLength(1);
  expect(labd.seen[0].headers["x-lab-web-pass"]).toBeUndefined();
});

test("a person's every call carries a pass of its own, for its method and target, signed with the web's key", async () => {
  await callLabd(person, "GET /api/devices/{name}", { params: { name: "m1 pro" } });
  await callLabd(person, "GET /api/devices/{name}", { params: { name: "m1 pro" } });
  await callLabd(person, "POST /api/devices/{name}/lease", { params: { name: "m2" }, body: { holder: "ada", ttl_sec: 3600 } });
  expect(labd.seen.map((s) => `${s.method} ${s.url}`)).toEqual([
    "GET /api/devices/m1%20pro",
    "GET /api/devices/m1%20pro",
    "POST /api/devices/m2/lease",
  ]);
  const passes = labd.seen.map((s) => s.headers["x-lab-web-pass"] as string);
  expect(new Set(passes).size).toBe(3);
  for (const [i, pass] of passes.entries()) {
    const [h, c, s] = pass.split(".");
    expect(verify(null, Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, "base64url"))).toBe(true);
    expect(claimsOf(pass)).toMatchObject({
      sub: "42",
      sid: "s-42",
      method: labd.seen[i].method,
      path: labd.seen[i].url,
    });
  }
  expect(labd.seen[2].body).toBe('{"holder":"ada","ttl_sec":3600}');
});

test("the pass is never written to the console", async () => {
  const lines: unknown[] = [];
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation((...a) => void lines.push(...a)),
  );
  labd.answer((_, res) => {
    res.statusCode = 401;
    res.setHeader("X-Lab-Pass-Refused", "pass");
    res.end("refused: labd did not take the Web pass\n");
  });
  await callLabd(person, "GET /api/people", {});
  spies.forEach((s) => s.mockRestore());
  labd.answer((_, res) => res.end("{}"));
  expect(JSON.stringify(lines)).not.toContain(labd.seen[0].headers["x-lab-web-pass"]);
});

test("labd is told the browser's address the tunnel named, and nothing it could not be", async () => {
  await callLabd(signedOut, "GET /api/status", {}, new Headers({ "CF-Connecting-IP": "203.0.113.7" }));
  await callLabd(signedOut, "GET /api/status", {}, new Headers({ "CF-Connecting-IP": "203.0.113.7, 10.0.0.1" }));
  await callLabd(signedOut, "GET /api/status", {}, new Headers({ "X-Lab-Client-IP": "198.51.100.1" }));
  expect(labd.seen.map((s) => s.headers["x-lab-client-ip"])).toEqual(["203.0.113.7", undefined, undefined]);
  expect(clientIP(new Headers({ "cf-connecting-ip": "2001:db8::1" }))).toBe("2001:db8::1");
});

test("a target is the route with each parameter escaped, the rest of a path segment by segment", () => {
  expect(targetOf("GET /api/devices/{name}", { name: "a/b?" })).toBe("/api/devices/a%2Fb%3F");
  expect(targetOf("GET /api/jobs/{id}/files/{name...}", { id: "7", name: "logs/dmesg 1.txt" })).toBe(
    "/api/jobs/7/files/logs/dmesg%201.txt",
  );
  expect(targetOf("GET /api/builds/{id}/log", { id: "3" }, { offset: "10", wait: "5" })).toBe(
    "/api/builds/3/log?offset=10&wait=5",
  );
  expect(() => targetOf("GET /api/devices/{name}", {})).toThrow();
});

const answer = (status: number, body = "", headers: Record<string, string> = {}): Answer => ({
  status,
  headers,
  body: Buffer.from(body),
});

test("labd's refusals are read once: the pass header first, then the status", () => {
  expect(refusalOf(undefined)).toEqual({ kind: "unreachable" });
  expect(refusalOf(answer(401, "refused: the session has ended: sign in again", { "x-lab-pass-refused": "session" }))).toEqual({
    kind: "session ended",
  });
  expect(refusalOf(answer(403, "This account is blocked.\n", { "x-lab-pass-refused": "blocked" }))).toEqual({
    kind: "blocked",
    sentence: "This account is blocked.",
  });
  expect(refusalOf(answer(401, "refused: labd did not take the Web pass", { "x-lab-pass-refused": "pass" }))).toMatchObject({
    kind: "refused",
    status: 401,
    passRefused: true,
  });
  for (const status of [401, 403, 404, 409, 429, 503]) {
    expect(refusalOf(answer(status, "why"))).toEqual({ kind: "refused", status, sentence: "why", passRefused: false });
  }
  expect(refusalOf(answer(502))).toEqual({ kind: "unreachable" });
});

test("labd not there is a refusal, not a failure of the page", async () => {
  process.env.LAB_WEB_LABD_SOCKET = join(dir, "none.sock");
  const called = await callLabd(signedOut, "GET /api/status", {});
  process.env.LAB_WEB_LABD_SOCKET = labd.socket;
  expect(called).toEqual({ ok: false, refusal: { kind: "unreachable" } });
});
