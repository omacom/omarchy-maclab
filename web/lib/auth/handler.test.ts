import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { handle, refusedReturn, returnPath } from "./handler";

afterEach(() => {
  delete process.env.LAB_WEB_SIGN_IN;
  delete process.env.LAB_WEB_SECRETS;
});

test("a sign-in returns only to a path of the Lab address", () => {
  expect(returnPath("/fleet?mac=m1-pro")).toBe("/fleet?mac=m1-pro");
  expect(returnPath("")).toBe("/");
  expect(returnPath(undefined)).toBe("/");
  for (const elsewhere of [
    "https://evil.example/",
    "//evil.example/x",
    "/\\evil.example",
    "\\\\evil.example",
    "http://lab.omarchy-mac.org/",
    "https://lab.omarchy-mac.org.evil.example/",
    "javascript:alert(1)",
    "fleet",
    "/\tevil",
    "/x/..//evil.example",
    "/./..//evil.example/x",
  ]) {
    expect(returnPath(elsewhere), elsewhere).toBeUndefined();
  }
});

const ask = (method: string, path: string, body?: BodyInit) =>
  handle(
    new Request(`https://lab.omarchy-mac.org/auth${path}`, {
      method,
      body,
      headers: { origin: "https://lab.omarchy-mac.org" },
    }),
    path,
  );

test("opens only the routes sign-in needs", async () => {
  process.env.LAB_WEB_SIGN_IN = "on";
  for (const [method, path] of [
    ["GET", "/get-session"],
    ["POST", "/sign-in/email"],
    ["POST", "/sign-up/email"],
    ["POST", "/update-user"],
    ["POST", "/delete-user"],
    ["POST", "/link-social"],
    ["GET", "/list-accounts"],
    ["GET", "/list-sessions"],
    ["POST", "/revoke-session"],
    ["POST", "/revoke-sessions"],
    ["POST", "/change-email"],
    ["GET", "/callback/google"],
    ["POST", "/callback/github"],
    ["GET", "/sign-in/social"],
    ["GET", "/error"],
    ["GET", "/ok"],
  ]) {
    expect((await ask(method, path)).status, `${method} ${path}`).toBe(404);
  }
});

test("refuses a sign-in that would return to another host", async () => {
  process.env.LAB_WEB_SIGN_IN = "on";
  const form = new FormData();
  form.set("return", "https://evil.example/");
  const answer = await ask("POST", "/sign-in/social", form);
  expect(answer.status).toBe(400);
  expect(await answer.text()).toBe(`${refusedReturn}\n`);
});

test("with sign-in off, has no route at all", async () => {
  process.env.LAB_WEB_SIGN_IN = "off";
  for (const [method, path] of [
    ["POST", "/sign-in/social"],
    ["GET", "/callback/github"],
    ["POST", "/sign-out"],
  ]) {
    expect((await ask(method, path)).status, `${method} ${path}`).toBe(404);
  }
});

test("a sign-out that cannot reach the store says so, and clears the browser's session all the same", async () => {
  process.env.LAB_WEB_SIGN_IN = "on";
  // No auth-secret: sign-in cannot start.
  const empty = mkdtempSync(join(tmpdir(), "no-secrets-"));
  process.env.LAB_WEB_SECRETS = empty;
  try {
    const answer = await handle(
      new Request("https://lab.omarchy-mac.org/auth/sign-out", {
        method: "POST",
        headers: { origin: "https://lab.omarchy-mac.org", cookie: "__Secure-lab.session_token=a.b" },
      }),
      "/sign-out",
    );
    expect(answer.status).toBe(503);
    expect(await answer.text()).toMatch(/did not reach/);
    expect(answer.headers.getSetCookie()).toEqual([
      "__Secure-lab.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
    ]);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("says who is signed in, for the header: nobody without a session", async () => {
  process.env.LAB_WEB_SIGN_IN = "on";
  const answer = await ask("GET", "/viewer");
  expect(answer.status).toBe(200);
  expect(answer.headers.get("cache-control")).toBe("private, no-store");
  expect(await answer.json()).toEqual({ person: null });
});
