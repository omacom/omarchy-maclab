import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { type FakeLabd, fakeLabd } from "../../test/fake-labd";
import { forgetKey } from "./pass";
import { callLabd } from "./client";
import { relay } from "./relay";
import { pollCuts, setSessionStore, signOut } from "./sessions";

// Signing out while labd refuses, does not answer, or cannot be asked. With a
// real labd: test/labd.test.ts.

let labd: FakeLabd;
let dir: string;
let deleted: string[];

beforeAll(async () => {
  labd = await fakeLabd();
  dir = mkdtempSync("/tmp/lab-sessions-");
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(join(dir, "pass.key"), privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  forgetKey();
  rmSync(dir, { recursive: true, force: true });
  await labd.stop();
});

beforeEach(() => {
  vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
  vi.stubEnv("LAB_WEB_PASS_KEY", join(dir, "pass.key"));
  forgetKey();
  deleted = [];
  setSessionStore({ active: async () => false, applyCut: async () => {}, deleteSession: async (id) => void deleted.push(id) });
});

test("says when labd did not end the session, and signs the browser out all the same", async () => {
  labd.answer((_, res) => {
    res.statusCode = 503;
    res.end("labd is busy.\n");
  });
  const refused = await signOut("s1");
  expect(refused.ok).toBe(false);
  expect(deleted).toEqual(["s1"]);

  vi.stubEnv("LAB_WEB_LABD_SOCKET", join(dir, "none.sock"));
  expect(await signOut("s2")).toEqual({ ok: false, refusal: { kind: "unreachable" } });
  expect(deleted).toEqual(["s1", "s2"]);
});

test("signs the browser out even when no pass can be made to tell labd", async () => {
  vi.stubEnv("LAB_WEB_PASS_KEY", join(dir, "none.key"));
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await signOut("s3")).toEqual({ ok: false, refusal: { kind: "unreachable" } });
  said.mockRestore();
  expect(deleted).toEqual(["s3"]);
});

test("the web retries a failed end on its cut poll, stopping after confirmation", async () => {
  let attempts = 0;
  labd.answer((q, res) => {
    if (q.url === "/api/web/cuts") return void res.end('{"cuts":[]}');
    if (JSON.parse(q.body).session === "retry" && ++attempts < 3) res.statusCode = 503;
    res.end();
  });
  expect((await signOut("retry")).ok).toBe(false);
  for (let i = 0; i < 3; i++) await pollCuts();
  expect(attempts).toBe(3);
  expect(deleted).toEqual(["retry"]);
});

test("a failed end cuts pending downloads and page reads as well as watched logs", async () => {
  const viewer = { signedIn: true as const, account: 1, session: "reads", sessionBegan: new Date() };
  const waiting: (() => void)[] = [];
  labd.answer((q, res) => {
    if (q.method === "POST") {
      res.statusCode = 503;
      res.end();
    } else {
      res.write("{");
      waiting.push(() => res.end("}"));
    }
  });
  const read = callLabd(viewer, "GET /api/me", {});
  const downloads = await Promise.all(["/api/jobs/7/files/report.txt", "/api/devices/m1/logs"].map(async path => {
    const response = await relay(viewer, "/relay" + path, "", new Headers());
    expect(response.status).toBe(200);
    return { body: response.text().catch(() => "closed") };
  }));
  await vi.waitFor(() => expect(waiting).toHaveLength(3));
  expect((await signOut("reads")).ok).toBe(false);
  waiting.forEach(finish => finish());
  expect(await Promise.all(downloads.map(d => d.body))).toEqual(["closed", "closed"]);
  expect((await read).ok).toBe(false);
});
