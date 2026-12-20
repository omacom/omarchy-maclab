import { afterEach, expect, test } from "vitest";
import { handle, refusedReturn, returnPath } from "./handler";

afterEach(() => {
  delete process.env.LAB_WEB_SIGN_IN;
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
