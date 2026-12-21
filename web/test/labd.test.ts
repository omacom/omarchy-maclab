// The web's client against a real labd on this machine: the passes the web
// mints, its own and a person's, are the passes labd takes; a signed-out
// viewer sends none; and the web keeps its sessions as labd's sign-in and
// cuts say.

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { callLabd, webItself } from "../lib/labd/client";
import { forgetKey, mintPass } from "../lib/labd/pass";
import { type Cut, pollCuts, type SessionStore, signIn, signOut, setSessionStore } from "../lib/labd/sessions";
import { signedOut, type Viewer } from "../lib/labd/viewer";
import { recordsFor } from "../lib/shell/records";
import { admin, ask, type Labd, startLabd } from "./labd";

// Where a page is sent, in place of Next's own redirect.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
const { forPage } = await import("../lib/labd/answer");

const minute = 60_000;

type Person = Extract<Viewer, { signedIn: true }>;

// The web's store of sessions, in memory, with what was done to it in order.
class Sessions implements SessionStore {
  async active(id: string) { return this.sessions.has(id); }
  sessions = new Map<string, Person>();
  accounts = new Map<number, Date>();
  done: string[] = [];
  private n = 0;

  make(account: number): Promise<Person> {
    if (!this.accounts.has(account)) this.accounts.set(account, new Date());
    const p: Person = { signedIn: true, account, session: `session-${++this.n}`, sessionBegan: new Date() };
    this.sessions.set(p.session, p);
    this.done.push(`made ${p.session}`);
    return Promise.resolve(p);
  }

  async applyCut({ account, at, erase }: Cut) {
    this.done.push(`cut ${account}${erase ? " erase" : ""}`);
    for (const [id, s] of this.sessions) if (s.account === account && s.sessionBegan < at) this.sessions.delete(id);
    if (erase && (this.accounts.get(account) ?? at) < at) this.accounts.delete(account);
  }

  async deleteSession(id: string) {
    this.done.push(`deleted ${id}`);
    this.sessions.delete(id);
  }
}

const bob = { account: 2, handle: "bob" };

describe("the web calls a real labd", { timeout: 3 * minute }, () => {
  let labd: Labd;
  const store = new Sessions();
  let ada: Person;

  beforeAll(async () => {
    labd = await startLabd();
    process.env.LAB_WEB_LABD_SOCKET = labd.socket;
    process.env.LAB_WEB_PASS_KEY = labd.keyFile;
    forgetKey();
    setSessionStore(store);
    const signedIn = await signIn(admin.account, admin.handle, () => store.make(admin.account));
    if (!signedIn.ok) throw new Error(`ada was not signed in: ${JSON.stringify(signedIn.called)}`);
    ada = signedIn.session;
  }, 3 * minute);

  afterAll(async () => {
    delete process.env.LAB_WEB_LABD_SOCKET;
    delete process.env.LAB_WEB_PASS_KEY;
    await labd?.stop();
  });

  test("search lists labd's builds and people only for a viewer who can open them", async () => {
    const build = await labd.queueBuild();
    const first = await signIn(1004, "hedy", () => store.make(1004));
    if (!first.ok) throw new Error("sign-in failed");
    expect(await recordsFor(signedOut, new Headers())).toEqual([]);
    expect(await recordsFor(first.session, new Headers())).toEqual([]);
    const links = await recordsFor(ada, new Headers());
    expect(links.map(item => item.href)).toContain("/builds/" + build);
    expect(links).toContainEqual({ label: "Person · @hedy", href: "/people?open=1004" });
  });

  test("Status is read for a signed-out viewer", async () => {
    const called = await callLabd(signedOut, "GET /api/status", {});
    expect(called.ok).toBe(true);
    if (!called.ok) return;
    expect(called.data.parts?.map((p) => p.name)).toContain("Server");
  });

  test("labd takes the person's pass the web mints, a new one for each call", async () => {
    for (let i = 0; i < 3; i++) {
      const called = await callLabd(ada, "GET /api/people", {});
      expect(called.ok, JSON.stringify(called)).toBe(true);
    }
    // Signed out, the same call is refused: the pass is what made it labd's Admin's.
    const refused = await callLabd(signedOut, "GET /api/people", {});
    expect(refused).toMatchObject({ ok: false, refusal: { kind: "refused", status: 401 } });
  });

  test("a pass labd takes once, for its own method and target alone", async () => {
    const pass = await mintPass(ada, "GET", "/api/people");
    const first = await ask(labd.socket, "/api/people", { "X-Lab-Web-Pass": pass });
    expect(first.status).toBe(200);
    const again = await ask(labd.socket, "/api/people", { "X-Lab-Web-Pass": pass });
    expect(again.status).toBe(401);
    expect(again.headers["x-lab-pass-refused"]).toBe("pass");
    const other = await mintPass(ada, "GET", "/api/people");
    const elsewhere = await ask(labd.socket, "/api/people?x=1", { "X-Lab-Web-Pass": other });
    expect(elsewhere.headers["x-lab-pass-refused"]).toBe("pass");
  });

  test("the web's own pass goes to its own calls alone", async () => {
    expect((await callLabd(webItself, "GET /api/web/cuts", {})).ok).toBe(true);
    await expect(callLabd(webItself, "GET /api/people", {})).rejects.toThrow(/no pass of the web's own/);
    await expect(callLabd(ada, "GET /api/web/cuts", {})).rejects.toThrow(/pass of the web's own/);
  });

  test("a pass for a person labd does not know is a session that has ended", async () => {
    const called = await callLabd({ ...ada, account: 999_999 }, "GET /api/people", {});
    expect(called).toEqual({ ok: false, refusal: { kind: "session ended" } });
  });

  test("a cut: the person's next call signs them out, and the poll deletes their older sessions", async () => {
    const signedIn = await signIn(bob.account, bob.handle, () => store.make(bob.account));
    if (!signedIn.ok) throw new Error(JSON.stringify(signedIn.called));
    const first = signedIn.session;
    const second = await store.make(bob.account);
    expect((await callLabd(first, "GET /api/my-macs", {})).ok).toBe(true);

    // An Admin ends all of bob's access: a cut.
    const ended = await callLabd(ada, "POST /api/people/{account}/end-all-access", {
      params: { account: String(bob.account) },
      body: { confirm: true },
    });
    expect(ended, JSON.stringify(ended)).toMatchObject({ ok: true, data: { done: true } });

    // bob's next page: labd refuses the pass, the web deletes the session
    // and sends the browser to sign in.
    const called = await callLabd(first, "GET /api/my-macs", {});
    expect(called).toEqual({ ok: false, refusal: { kind: "session ended" } });
    await expect(forPage(called, first, "/my-macs")).rejects.toThrow("redirect /sign-in?return=%2Fmy-macs");
    expect(store.sessions.has(first.session)).toBe(false);

    // The poll deletes the rest of bob's sessions from before the cut, and
    // acknowledges it: the next poll lists it no more.
    expect(store.sessions.has(second.session)).toBe(true);
    expect(await pollCuts()).toMatchObject({ ok: true, data: { cuts: [{ account: bob.account, erase: false }] } });
    expect(store.sessions.has(second.session)).toBe(false);
    expect(store.sessions.has(ada.session)).toBe(true);
    expect(await pollCuts()).toMatchObject({ ok: true, data: { cuts: [] } });
  });

  test("a sign-in applies the person's cuts before the web makes the session, which then counts", async () => {
    const initial = await signIn(bob.account, bob.handle, () => store.make(bob.account));
    if (!initial.ok) throw new Error(JSON.stringify(initial.called));
    const before = initial.session;
    const ended = await callLabd(ada, "POST /api/people/{account}/end-all-access", {
      params: { account: String(bob.account) },
      body: { confirm: true },
    });
    expect(ended.ok).toBe(true);
    store.done.length = 0;
    const signedIn = await signIn(bob.account, bob.handle, () => store.make(bob.account));
    if (!signedIn.ok) throw new Error(JSON.stringify(signedIn.called));
    expect(store.done).toEqual(["cut 2", `made ${signedIn.session.session}`]);
    expect(store.sessions.has(before.session)).toBe(false);
    expect((await callLabd(signedIn.session, "GET /api/my-macs", {})).ok).toBe(true);
    // The cut was acknowledged with the sign-in.
    expect(await pollCuts()).toMatchObject({ ok: true, data: { cuts: [] } });
  });

  test("signing out of one session: labd refuses its pass from then on", async () => {
    const signedIn = await signIn(bob.account, bob.handle, () => store.make(bob.account));
    if (!signedIn.ok) throw new Error(JSON.stringify(signedIn.called));
    const s = signedIn.session;
    expect((await callLabd(s, "GET /api/my-macs", {})).ok).toBe(true);
    await signOut(s.session);
    expect(store.sessions.has(s.session)).toBe(false);
    expect(await callLabd(s, "GET /api/my-macs", {})).toEqual({ ok: false, refusal: { kind: "session ended" } });
  });

  test("a Blocked account gets no session", async () => {
    const grace = { account: 3, handle: "grace" };
    const initial = await signIn(grace.account, grace.handle, () => store.make(grace.account));
    if (!initial.ok) throw new Error(JSON.stringify(initial.called));
    const blocked = await callLabd(ada, "POST /api/people/{id}/block", {
      params: { id: String(grace.account) },
      body: { reason: "a test", confirm: true },
    });
    expect(blocked, JSON.stringify(blocked)).toMatchObject({ ok: true, data: { done: true } });
    const make = vi.fn(() => store.make(grace.account));
    const signedIn = await signIn(grace.account, grace.handle, make);
    expect(signedIn).toMatchObject({ ok: false, called: { ok: false, refusal: { kind: "refused", status: 403 } } });
    expect(make).not.toHaveBeenCalled();
    expect((await pollCuts()).ok).toBe(true);
  });

  test("no pass is in a line labd writes", () => {
    expect(labd.said()).not.toMatch(/eyJhbGciOiJFZERTQSI/);
  });
});
