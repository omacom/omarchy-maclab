// The web's client against a real labd on this machine: the passes the web
// mints are the passes labd takes, and a signed-out viewer sends none.

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { callLabd } from "../lib/labd/client";
import { forgetKey, mintPass } from "../lib/labd/pass";
import { signedOut, type Viewer } from "../lib/labd/viewer";
import { admin, ask, type Labd, startLabd } from "./labd";

const minute = 60_000;

describe("the web calls a real labd", { timeout: 3 * minute }, () => {
  let labd: Labd;
  const person: Viewer = { signedIn: true, account: admin.account, session: "web-session-1", sessionBegan: new Date() };

  beforeAll(async () => {
    labd = await startLabd();
    process.env.LAB_WEB_LABD_SOCKET = labd.socket;
    process.env.LAB_WEB_PASS_KEY = labd.keyFile;
    forgetKey();
  }, 3 * minute);

  afterAll(async () => {
    delete process.env.LAB_WEB_LABD_SOCKET;
    delete process.env.LAB_WEB_PASS_KEY;
    await labd?.stop();
  });

  test("Status is read for a signed-out viewer", async () => {
    const called = await callLabd(signedOut, "GET /api/status", {});
    expect(called.ok).toBe(true);
    if (!called.ok) return;
    expect(called.data.parts?.map((p) => p.name)).toContain("Server");
  });

  test("labd takes the person's pass the web mints, a new one for each call", async () => {
    for (let i = 0; i < 3; i++) {
      const called = await callLabd(person, "GET /api/people", {});
      expect(called.ok, JSON.stringify(called)).toBe(true);
    }
    // Signed out, the same call is refused: the pass is what made it labd's Admin's.
    const refused = await callLabd(signedOut, "GET /api/people", {});
    expect(refused).toMatchObject({ ok: false, refusal: { kind: "refused", status: 401 } });
  });

  test("a pass labd takes once, for its own method and target alone", async () => {
    const pass = await mintPass(person as Extract<Viewer, { signedIn: true }>, "GET", "/api/people");
    const first = await ask(labd.socket, "/api/people", { "X-Lab-Web-Pass": pass });
    expect(first.status).toBe(200);
    const again = await ask(labd.socket, "/api/people", { "X-Lab-Web-Pass": pass });
    expect(again.status).toBe(401);
    expect(again.headers["x-lab-pass-refused"]).toBe("pass");
    const other = await mintPass(person as Extract<Viewer, { signedIn: true }>, "GET", "/api/people");
    const elsewhere = await ask(labd.socket, "/api/people?x=1", { "X-Lab-Web-Pass": other });
    expect(elsewhere.headers["x-lab-pass-refused"]).toBe("pass");
  });

  test("a pass for a person labd does not know is a session that has ended", async () => {
    const called = await callLabd({ ...person, account: 999_999 } as Viewer, "GET /api/people", {});
    expect(called).toEqual({ ok: false, refusal: { kind: "session ended" } });
  });

  test("the pass is in no line labd writes", () => {
    expect(labd.said()).not.toMatch(/eyJhbGciOiJFZERTQSI/);
  });
});
