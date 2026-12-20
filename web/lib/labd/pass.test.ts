import { generateKeyPairSync, type KeyObject, verify } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterEach, beforeEach, expect, test } from "vitest";
import { forgetKey, mintOwnPass, mintPass } from "./pass";

let dir: string;
let publicKey: KeyObject;
let privatePem: string;

const holder = { account: 1001, session: "session-1", sessionBegan: new Date("2026-12-20T00:00:00.5Z") };

function keyFile(contents: string, mode = 0o600) {
  const path = join(dir, "pass.key");
  writeFileSync(path, contents);
  chmodSync(path, mode);
  process.env.LAB_WEB_PASS_KEY = path;
  forgetKey();
  return path;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pass-"));
  const pair = generateKeyPairSync("ed25519");
  publicKey = pair.publicKey;
  privatePem = pair.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  keyFile(privatePem);
});

afterEach(() => {
  delete process.env.LAB_WEB_PASS_KEY;
  forgetKey();
  rmSync(dir, { recursive: true, force: true });
});

const part = (token: string, i: number) => JSON.parse(Buffer.from(token.split(".")[i], "base64url").toString());

test("a pass is labd's exact form: EdDSA, its own type, and the ten claims, signed with the web's key", async () => {
  const now = Date.parse("2026-12-20T01:00:00.25Z");
  const pass = await mintPass(holder, "GET", "/api/devices?x=1", now);
  const [h, c, s] = pass.split(".");
  expect(pass).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  expect(Buffer.from(h, "base64url").toString()).toBe('{"alg":"EdDSA","typ":"lab-web-pass+jwt"}');
  const claims = part(pass, 1);
  expect(Object.keys(claims).sort()).toEqual(
    ["aud", "auth_time", "exp", "iat", "iss", "jti", "method", "path", "sid", "sub"].sort(),
  );
  expect(claims).toMatchObject({
    iss: "web",
    aud: "labd",
    sub: "1001",
    sid: "session-1",
    auth_time: holder.sessionBegan.getTime() / 1000,
    iat: now / 1000,
    exp: now / 1000 + 30,
    method: "GET",
    path: "/api/devices?x=1",
  });
  expect(verify(null, Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, "base64url"))).toBe(true);
});

test("each pass is a new one, with its own id", async () => {
  const a = await mintPass(holder, "GET", "/api/devices");
  const b = await mintPass(holder, "GET", "/api/devices");
  expect(a).not.toBe(b);
  expect(part(a, 1).jti).not.toBe(part(b, 1).jti);
});

test("the key is read from a file the web's user alone can read, and only an Ed25519 private key", async () => {
  keyFile(privatePem, 0o640);
  await expect(mintPass(holder, "GET", "/api/x")).rejects.toThrow(/can be read by other accounts/);
  keyFile(privatePem, 0o604);
  await expect(mintPass(holder, "GET", "/api/x")).rejects.toThrow(/can be read by other accounts/);
  keyFile(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }) as string);
  await expect(mintPass(holder, "GET", "/api/x")).rejects.toThrow(/no Ed25519 key/);
  keyFile("not a key");
  await expect(mintPass(holder, "GET", "/api/x")).rejects.toThrow(/no private key/);
  process.env.LAB_WEB_PASS_KEY = join(dir, "none");
  forgetKey();
  await expect(mintPass(holder, "GET", "/api/x")).rejects.toThrow(/no plain file/);
  // Put right, it is read at the next pass.
  keyFile(privatePem);
  await expect(mintPass(holder, "GET", "/api/x")).resolves.toMatch(/\./);
});

test("the key is read once, and what it says is never in an error", async () => {
  const path = keyFile(privatePem);
  await mintPass(holder, "GET", "/api/x");
  writeFileSync(path, "changed");
  await expect(mintPass(holder, "GET", "/api/x")).resolves.toMatch(/\./);
  keyFile(privatePem.replace("PRIVATE KEY-----\n", "PRIVATE KEY-----\nAAAA"));
  const err = await mintPass(holder, "GET", "/api/x").catch((e: Error) => e);
  expect(inspect(err)).not.toContain(privatePem.split("\n")[1]);
});

test("a pass names a person, a session and a path, or none is made", async () => {
  await expect(mintPass({ ...holder, account: 0 }, "GET", "/api/x")).rejects.toThrow();
  await expect(mintPass({ ...holder, session: "" }, "GET", "/api/x")).rejects.toThrow();
  await expect(mintPass({ ...holder, session: "s".repeat(129) }, "GET", "/api/x")).rejects.toThrow();
  await expect(mintPass(holder, "GET", "api/x")).rejects.toThrow();
});

test("the web's own pass names no person: its own type, sub web, and no session", async () => {
  const now = Date.parse("2026-12-20T01:00:00Z");
  const pass = await mintOwnPass("GET", "/api/web/cuts", now);
  const [h, c, s] = pass.split(".");
  expect(Buffer.from(h, "base64url").toString()).toBe('{"alg":"EdDSA","typ":"lab-web-own-pass+jwt"}');
  const claims = part(pass, 1);
  expect(Object.keys(claims).sort()).toEqual(["aud", "exp", "iat", "iss", "jti", "method", "path", "sub"]);
  expect(claims).toMatchObject({ iss: "web", aud: "labd", sub: "web", iat: now / 1000, exp: now / 1000 + 30, method: "GET", path: "/api/web/cuts" });
  expect(verify(null, Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, "base64url"))).toBe(true);
});
