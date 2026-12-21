// The Web pass: what the web sends labd with each call it makes for a
// signed-in person (ADR 0007). labd reads it in internal/webpass, and only
// in the exact form written there: a compact JWS signed with the web's
// Ed25519 key, whose header is {"alg":"EdDSA","typ":"lab-web-pass+jwt"} and
// whose claims are iss, aud, sub, sid, auth_time, jti, iat, exp, method and
// path, and nothing else.
//
// A pass is made for one call, its method and its target as sent (the query
// with it), and is good for 30 s: labd takes it once, within a minute. None
// is kept, so none is sent twice.
//
// The web's own pass, for its own calls (/api/web/: a sign-in, a session
// ended, the cuts), names no person: its type is lab-web-own-pass+jwt, its
// sub is "web", and it has no sid or auth_time.
//
// The key is read once, from a file only the web's user can read, and stays
// in this process's memory as a key object: it is never exported, and
// neither it nor a pass is ever logged.

import { createPrivateKey, type KeyObject, randomUUID, sign } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";

export const passHeader = "X-Lab-Web-Pass";

// Where the mini's set-up puts the web's key (the plan's "Who a person is").
const keyFile = () => process.env.LAB_WEB_PASS_KEY || "/var/lab-web/secrets/pass.key";

// How long a pass is good for: labd takes none good for more than 60 s.
const life = 30;

// labd keeps and logs a pass's id and its session's whole, up to 128 bytes.
const longestID = 128;

const headerOf = (typ: string) => Buffer.from(JSON.stringify({ alg: "EdDSA", typ })).toString("base64url");
const personHeader = headerOf("lab-web-pass+jwt");
const ownHeader = headerOf("lab-web-own-pass+jwt");

// The person a pass is for: their GitHub account id, and the web's session
// they are in, with when it began.
export type PassHolder = {
  account: number;
  session: string;
  sessionBegan: Date;
};

let key: Promise<KeyObject> | undefined;

// The web's key, read the first time a pass is made. A file anyone but the
// web's user could read, or one that holds no Ed25519 private key, is
// refused, and asked again at the next pass.
function signingKey(): Promise<KeyObject> {
  key ??= readKey(keyFile()).catch((err: unknown) => {
    key = undefined;
    throw err;
  });
  return key;
}

async function readKey(path: string): Promise<KeyObject> {
  const st = await lstat(path).catch(() => undefined);
  if (!st?.isFile()) throw new Error(`no Web pass key: ${path} is no plain file`);
  if (st.uid !== process.getuid?.()) throw new Error(`no Web pass key: ${path} is not the web's user's`);
  if ((st.mode & 0o077) !== 0) throw new Error(`no Web pass key: ${path} can be read by other accounts: chmod 600 it`);
  const pem = await readFile(path);
  let k: KeyObject;
  try {
    k = createPrivateKey({ key: pem, format: "pem" });
  } catch {
    throw new Error(`no Web pass key: ${path} holds no private key in PEM`);
  } finally {
    pem.fill(0);
  }
  if (k.asymmetricKeyType !== "ed25519") throw new Error(`no Web pass key: ${path} holds no Ed25519 key`);
  return k;
}

const seconds = (ms: number) => ms / 1000;

function forTarget(target: string) {
  if (!target.startsWith("/")) throw new Error("a pass is for a target that is a path");
}

async function signed(header: string, claims: object): Promise<string> {
  const signed = `${header}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;
  const signature = sign(null, Buffer.from(signed), await signingKey());
  return `${signed}.${signature.toString("base64url")}`;
}

// A new pass of holder's for one call: method and the target as it is sent.
export async function mintPass(holder: PassHolder, method: string, target: string, now = Date.now()): Promise<string> {
  if (!Number.isSafeInteger(holder.account) || holder.account <= 0) throw new Error("a pass names a GitHub account id");
  if (!holder.session || Buffer.byteLength(holder.session) > longestID) throw new Error("a pass names a session of the web's");
  forTarget(target);
  return signed(personHeader, {
    iss: "web",
    aud: "labd",
    sub: String(holder.account),
    sid: holder.session,
    auth_time: seconds(holder.sessionBegan.getTime()),
    jti: randomUUID(),
    iat: seconds(now),
    exp: seconds(now) + life,
    method,
    path: target,
  });
}

// A new pass of the web's own, for one of its own calls.
export async function mintOwnPass(method: string, target: string, now = Date.now()): Promise<string> {
  forTarget(target);
  return signed(ownHeader, {
    iss: "web",
    aud: "labd",
    sub: "web",
    jti: randomUUID(),
    iat: seconds(now),
    exp: seconds(now) + life,
    method,
    path: target,
  });
}

// For the tests: forget the key read, so that the next pass reads it again.
export function forgetKey() {
  key = undefined;
}
