// The sign-in store as Better Auth uses it, in this process: what it keeps,
// how long a session lives, and what a cut of labd's deletes.

import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { type Auth, adapterOf, startAuth } from "./auth";
import { placeholderEmail } from "./github";
import { hashOf, openStore, storeOfSessions } from "./store";

// The store as each release made it, oldest first.
const schemas = join(import.meta.dirname, "schema");
const releases = readdirSync(schemas)
  .filter((f) => f.endsWith(".sql"))
  .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));

const schemaOf = (db: ReturnType<typeof openStore>) =>
  (
    db
      .prepare(`SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type DESC, name`)
      .all() as { sql: string }[]
  ).map(({ sql }) => `${sql};`);


const day = 24 * 60 * 60_000;
const secret = randomBytes(32).toString("base64");

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "auth-store-"));
  file = join(dir, "data", "auth.db");
});

afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

// A cookie's value as Better Auth signs it: the value, a dot, and its
// HMAC-SHA256 under the secret.
const signed = (value: string, key = secret) =>
  encodeURIComponent(`${value}.${createHmac("sha256", key).update(value).digest("base64")}`);

async function person(auth: Auth, account: number, handle: string) {
  const ctx = await auth.$context;
  const user = await ctx.internalAdapter.createUser(
    { name: handle, email: placeholderEmail(String(account)), emailVerified: false },
    { method: "oauth", oauth: { providerId: "github" } },
  );
  await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "github", accountId: String(account) });
  return user;
}

async function sessionOf(auth: Auth, userId: string) {
  const ctx = await auth.$context;
  const made = await ctx.internalAdapter.createSession(userId);
  return { id: made.id, token: made.token, cookie: `${ctx.authCookies.sessionToken.name}=${signed(made.token)}` };
}

const asked = (auth: Auth, cookie: string) => auth.api.getSession({ headers: new Headers({ cookie }) });

const rows = (db: ReturnType<typeof openStore>, table: string) =>
  db.prepare(`SELECT * FROM "${table}"`).all() as Record<string, unknown>[];

describe("the store", () => {
  test("a fresh one is made where there is none, and started again it starts cleanly with what it held", async () => {
    expect(existsSync(file)).toBe(false);
    const first = await startAuth(file, secret);
    const ada = await person(first, 1001, "ada");
    expect(existsSync(file)).toBe(true);
    const again = await startAuth(file, secret);
    const ctx = await again.$context;
    expect((await ctx.internalAdapter.findUserById(ada.id))?.name).toBe("ada");
  });

  test("is made as the newest release's store says (schema/): a change to it is a new release of the store", async () => {
    await startAuth(file, secret);
    const newest = releases.at(-1) ?? "";
    const pinned = readFileSync(join(schemas, newest), "utf8")
      .split("\n")
      .filter((line) => line && !line.startsWith("--"));
    expect(schemaOf(openStore(file))).toEqual(pinned);
  });

  test.each(releases)("a store made by release %s starts cleanly and signs people in", async (release) => {
    mkdirSync(join(dir, "data"), { recursive: true });
    const old = openStore(file);
    old.exec(readFileSync(join(schemas, release), "utf8"));
    old.close();
    const auth = await startAuth(file, secret);
    const ada = await person(auth, 1001, "ada");
    const made = await sessionOf(auth, ada.id);
    expect((await asked(auth, made.cookie))?.user.id).toBe(ada.id);
  });

  test("keeps Better Auth's check of its schema, the hashing of tokens put in front of it", async () => {
    const ctx = await (await startAuth(file, secret)).$context;
    expect(ctx.explicitSchemaCheck).toBeTypeOf("function");
  });

  test("its file deleted, the web starts with an empty one", async () => {
    const first = await startAuth(file, secret);
    await person(first, 1001, "ada");
    rmSync(file);
    const fresh = await startAuth(file, secret);
    expect((await fresh.$context).internalAdapter).toBeDefined();
    expect(rows(openStore(file), "user")).toEqual([]);
  });

  test("keeps only a hash of a session's token: the token from the store, sent as the cookie, signs nobody in", async () => {
    const auth = await startAuth(file, secret);
    const ada = await person(auth, 1001, "ada");
    const s = await sessionOf(auth, ada.id);
    expect((await asked(auth, s.cookie))?.user.name).toBe("ada");

    const [stored] = rows(openStore(file), "session");
    expect(stored.token).toBe(hashOf(s.token));
    expect(stored.token).not.toBe(s.token);
    const name = (await auth.$context).authCookies.sessionToken.name;
    // As it is in the store, and signed with the web's own secret too.
    expect(await asked(auth, `${name}=${encodeURIComponent(String(stored.token))}`)).toBeNull();
    expect(await asked(auth, `${name}=${signed(String(stored.token))}`)).toBeNull();
    // The real token unsigned, or signed with another secret, signs nobody in either.
    expect(await asked(auth, `${name}=${encodeURIComponent(s.token)}`)).toBeNull();
    expect(await asked(auth, `${name}=${signed(s.token, "another secret of thirty-two bytes!!")}`)).toBeNull();
  });

  test("holds no e-mail address, GitHub token, browser name or address", async () => {
    const auth = await startAuth(file, secret);
    const ctx = await auth.$context;
    const ada = await person(auth, 1001, "ada");
    await ctx.internalAdapter.createSession(ada.id);
    const db = openStore(file);
    expect(rows(db, "user")).toMatchObject([{ name: "ada", email: "1001@github.invalid", image: null }]);
    for (const s of rows(db, "session")) {
      expect(s.ipAddress ?? null).toBeNull();
      expect(s.userAgent ?? null).toBeNull();
    }
    for (const a of rows(db, "account")) {
      for (const field of ["accessToken", "refreshToken", "idToken", "scope", "password"]) expect(a[field] ?? null).toBeNull();
    }
  });
});

describe("a session's life", () => {
  test("one used on day 29 is still good on day 31; one left unused for 30 days is not", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = new Date("2026-12-01T00:00:00Z").getTime();
    vi.setSystemTime(start);
    const auth = await startAuth(file, secret);
    const ada = await person(auth, 1001, "ada");
    const used = await sessionOf(auth, ada.id);
    const unused = await sessionOf(auth, ada.id);

    vi.setSystemTime(start + 29 * day);
    const refreshed = await auth.api.getSession({ headers: new Headers({ cookie: used.cookie }), returnHeaders: true });
    expect(refreshed.response?.user.name).toBe("ada");
    // The cookie lives on with the session.
    const cookie = refreshed.headers.getSetCookie().find((c) => c.includes("session_token="));
    expect(cookie).toMatch(/Max-Age=2592000/);

    vi.setSystemTime(start + 30 * day + 1000);
    const store = storeOfSessions(() => adapterOf(auth));
    expect(await store.active(unused.id)).toBe(false);
    expect(await store.active(used.id)).toBe(true);
    expect(await asked(auth, unused.cookie)).toBeNull();
    vi.setSystemTime(start + 31 * day);
    expect((await asked(auth, used.cookie))?.user.name).toBe("ada");
  });

  test("moves its end on at most once a day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = new Date("2026-12-01T00:00:00Z").getTime();
    vi.setSystemTime(start);
    const auth = await startAuth(file, secret);
    const s = await sessionOf(auth, (await person(auth, 1001, "ada")).id);
    vi.setSystemTime(start + 60 * 60_000);
    const soon = await auth.api.getSession({ headers: new Headers({ cookie: s.cookie }), returnHeaders: true });
    expect(soon.headers.getSetCookie()).toEqual([]);
  });
});

describe("labd's cuts, applied to the store", () => {
  test("delete the account's sessions begun before the cut, and none begun after", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    const auth = await startAuth(file, secret);
    const store = storeOfSessions(() => adapterOf(auth));
    const ada = await person(auth, 1001, "ada");
    const bob = await person(auth, 1002, "bob");
    const before = await sessionOf(auth, ada.id);
    const bobs = await sessionOf(auth, bob.id);
    vi.setSystemTime(new Date("2026-12-01T00:01:00Z"));
    const at = new Date();
    vi.setSystemTime(new Date("2026-12-01T00:02:00Z"));
    const after = await sessionOf(auth, ada.id);

    await store.applyCut({ account: 1001, at, erase: false });
    expect(await asked(auth, before.cookie)).toBeNull();
    expect((await asked(auth, after.cookie))?.user.name).toBe("ada");
    expect((await asked(auth, bobs.cookie))?.user.name).toBe("bob");
    // Applied again, or late, it changes nothing more.
    await store.applyCut({ account: 1001, at, erase: false });
    expect((await asked(auth, after.cookie))?.user.name).toBe("ada");
  });

  test("a forgetting erases the account made before it, whole, and never one made after", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    const auth = await startAuth(file, secret);
    const store = storeOfSessions(() => adapterOf(auth));
    const old = await person(auth, 1001, "ada");
    await sessionOf(auth, old.id);
    vi.setSystemTime(new Date("2026-12-01T00:01:00Z"));
    const at = new Date();
    vi.setSystemTime(new Date("2026-12-01T00:02:00Z"));
    await store.applyCut({ account: 1001, at, erase: true });
    const db = openStore(file);
    expect(rows(db, "user")).toEqual([]);
    expect(rows(db, "account")).toEqual([]);
    expect(rows(db, "session")).toEqual([]);

    const again = await person(auth, 1001, "ada");
    const s = await sessionOf(auth, again.id);
    await store.applyCut({ account: 1001, at, erase: true });
    expect((await asked(auth, s.cookie))?.user.id).toBe(again.id);
    expect(again.id).not.toBe(old.id);
  });

  test("deleting one session leaves the person's others", async () => {
    const auth = await startAuth(file, secret);
    const store = storeOfSessions(() => adapterOf(auth));
    const ada = await person(auth, 1001, "ada");
    const one = await sessionOf(auth, ada.id);
    const other = await sessionOf(auth, ada.id);
    await store.deleteSession(one.id);
    expect(await store.active(one.id)).toBe(false);
    expect(await store.active(other.id)).toBe(true);
    expect(await asked(auth, one.cookie)).toBeNull();
    expect((await asked(auth, other.cookie))?.user.name).toBe("ada");
  });
});

describe("the cookie and the callback", () => {
  test("the session's cookie is host-only on the Lab address, secure, and named for its build", async () => {
    const auth = await startAuth(file, secret);
    const ctx = await auth.$context;
    const ada = await person(auth, 1001, "ada");
    const made = await sessionOf(auth, ada.id);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2 * day);
    const { headers } = await auth.api.getSession({ headers: new Headers({ cookie: made.cookie }), returnHeaders: true });
    const [cookie = ""] = headers.getSetCookie().filter((c) => c.includes("session_token="));
    expect(ctx.authCookies.sessionToken.name).toBe("__Secure-lab.session_token");
    expect(cookie).toMatch(/^__Secure-lab\.session_token=/);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Lax/i);
    expect(cookie).toMatch(/; Path=\//);
    expect(cookie).not.toMatch(/Domain=/i);
  });

  test("Better Auth takes no callback to another host", async () => {
    for (const [name, value] of [["github-client-id", "an-id"], ["github-client-secret", "a-secret"]]) {
      writeFileSync(join(dir, name), value);
      chmodSync(join(dir, name), 0o600);
    }
    process.env.LAB_WEB_SECRETS = dir;
    onTestFinished(() => void delete process.env.LAB_WEB_SECRETS);
    const auth = await startAuth(file, secret);
    let n = 0;
    const asked = (callbackURL: string, ip = `198.51.100.${++n}`) =>
      auth.handler(
        new Request("https://lab.omarchy-mac.org/auth/sign-in/social", {
          method: "POST",
          headers: { origin: "https://lab.omarchy-mac.org", "content-type": "application/json", "cf-connecting-ip": ip },
          body: JSON.stringify({ provider: "github", callbackURL }),
        }),
      );
    const lab = await asked("https://lab.omarchy-mac.org/status");
    expect(lab.status).toBe(200);
    const to = new URL(((await lab.json()) as { url: string }).url);
    expect(to.searchParams.get("redirect_uri")).toBe("https://lab.omarchy-mac.org/auth/callback/github");
    expect(to.searchParams.get("scope")).toBeNull();
    for (const callbackURL of ["https://evil.example/", "//evil.example/", "https://docs.omarchy-mac.org/"]) {
      const answer = await asked(callbackURL);
      expect(answer.status, callbackURL).toBe(403);
      expect(await answer.text(), callbackURL).toMatch(/callback/i);
    }
  });

  test("Better Auth's rate limit counts each browser by the address the tunnel names", async () => {
    for (const [name, value] of [["github-client-id", "an-id"], ["github-client-secret", "a-secret"]]) {
      writeFileSync(join(dir, name), value);
      chmodSync(join(dir, name), 0o600);
    }
    process.env.LAB_WEB_SECRETS = dir;
    onTestFinished(() => void delete process.env.LAB_WEB_SECRETS);
    const auth = await startAuth(file, secret);
    const asked = (ip: string) =>
      auth.handler(
        new Request("https://lab.omarchy-mac.org/auth/sign-in/social", {
          method: "POST",
          headers: { origin: "https://lab.omarchy-mac.org", "content-type": "application/json", "cf-connecting-ip": ip },
          body: JSON.stringify({ provider: "github", callbackURL: "https://lab.omarchy-mac.org/" }),
        }),
      );
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await asked("203.0.113.1")).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect((await asked("203.0.113.2")).status).toBe(200);
  });
});
