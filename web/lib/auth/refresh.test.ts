// A page's answer carries the session's cookie again, with its end moved on,
// once a day of use (proxy.ts): so a browser that keeps using the lab keeps
// its session past 30 days, and one that stops loses it.

import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const day = 24 * 60 * 60_000;
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "auth-refresh-"));
  writeFileSync(join(dir, "auth-secret"), randomBytes(32).toString("base64"));
  chmodSync(join(dir, "auth-secret"), 0o600);
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  vi.stubEnv("LAB_WEB_SECRETS", dir);
  vi.stubEnv("LAB_WEB_AUTH_DB", join(dir, "data", "auth.db"));
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

// The session's cookie as the browser would keep it from an answer.
const kept = (setCookie: string[]) => setCookie.find((c) => c.includes(".session_token="))?.split(";")[0];

test("a page's answer moves the session's end on once a day; a session left 30 days is gone", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const start = Date.now();
  const { auth } = await import("./auth");
  const { viewerOf } = await import("./session");
  const { proxy } = await import("@/proxy");
  const a = await auth();
  const ctx = await a.$context;
  const user = await ctx.internalAdapter.createUser(
    { name: "ada", email: "1001@github.invalid", emailVerified: false },
    { method: "oauth", oauth: { providerId: "github" } },
  );
  await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "github", accountId: "1001" });
  const made = await ctx.internalAdapter.createSession(user.id);
  // Signed as Better Auth signs it: the value, a dot, its HMAC-SHA256.
  const mac = createHmac("sha256", ctx.secret).update(made.token).digest("base64");
  let cookie = `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${made.token}.${mac}`)}`;

  const page = async () => {
    const answer = await proxy(
      new NextRequest("https://lab.omarchy-mac.org/status", { headers: { host: "lab.omarchy-mac.org", cookie } }),
    );
    return answer.headers.getSetCookie();
  };
  const signedIn = async () => (await viewerOf(new Headers({ cookie }))).signedIn;

  // The same day: nothing to move on.
  expect(kept(await page())).toBeUndefined();
  // Used every 29 days: still signed in on day 31, and on day 59.
  for (const at of [29, 58]) {
    vi.setSystemTime(start + at * day);
    const set = await page();
    expect(set.find((c) => c.includes(".session_token="))).toMatch(/Max-Age=2592000/);
    cookie = kept(set) ?? cookie;
  }
  vi.setSystemTime(start + 59 * day);
  expect(await signedIn()).toBe(true);
  // Left 30 days and more: gone, and the page's answer carries no session.
  vi.setSystemTime(start + 58 * day + 30 * day + 60_000);
  expect(await signedIn()).toBe(false);
  expect(kept(await page())).not.toMatch(/=[^;]+\./);
});

test("the Docs address's answers never carry the cookie, where the Lab address's would", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { auth } = await import("./auth");
  const { proxy } = await import("@/proxy");
  const ctx = await (await auth()).$context;
  const user = await ctx.internalAdapter.createUser(
    { name: "grace", email: "1002@github.invalid", emailVerified: false },
    { method: "oauth", oauth: { providerId: "github" } },
  );
  await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "github", accountId: "1002" });
  const made = await ctx.internalAdapter.createSession(user.id);
  const mac = createHmac("sha256", ctx.secret).update(made.token).digest("base64");
  const cookie = `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${made.token}.${mac}`)}`;
  // Due for its daily move on.
  vi.setSystemTime(Date.now() + 2 * day);
  const at = (host: string) =>
    proxy(new NextRequest(`https://${host}/`, { headers: { host, cookie } })).then((a) => a.headers.getSetCookie());
  expect(await at("docs.omarchy-mac.org")).toEqual([]);
  expect(kept(await at("lab.omarchy-mac.org"))).toBeDefined();
});
