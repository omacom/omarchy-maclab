import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { type FakeLabd, fakeLabd } from "../../test/fake-labd";
import { forgetKey } from "./pass";
import { setSessionStore, signOut } from "./sessions";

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
