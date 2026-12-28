import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { callLabd } from "@/lib/labd/client";
import { showPeople, type PeopleAct } from "@/app/(lab)/people/data";
import type { MyMacAct } from "@/components/my-macs/types";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { load as terms } from "@/app/(lab)/terms/data";
import { load as account } from "@/app/(lab)/me/data";
import * as me from "@/app/(lab)/me/actions";
import { loadLend, loadConfirm } from "@/app/(lab)/lend/data";
import * as lend from "@/app/(lab)/lend/actions";
import { load as mine } from "@/app/(lab)/my-macs/data";
import * as macs from "@/app/(lab)/my-macs/actions";
import { peopleAct } from "@/app/(lab)/people/actions";
import { load as pending, approve } from "@/app/(lab)/sign-in/mac/[id]/data";
import { pollCuts, signIn } from "@/lib/labd/sessions";
import { forgetKey } from "@/lib/labd/pass";
import * as viewers from "@/lib/labd/viewer";
import { seed } from "./fleet-seed";
import { admin, startLabd, type Labd } from "./labd";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
let labd: Labd;
let viewer: viewers.Viewer = viewers.signedOut;
async function login({ account, handle }: typeof admin) {
  const result = await signIn(account, handle, async () => ({
    signedIn: true as const,
    account,
    session: "browser-" + account,
    sessionBegan: new Date(),
  }));
  if (!result.ok) throw new Error("Could not sign in");
  return result.session;
}
beforeAll(async () => {
  labd = await startLabd((data, ready) => seed(data, ready, 8));
  const dir = mkdtempSync(join(tmpdir(), "people-store-"));
  writeFileSync(join(dir, "auth-secret"), randomBytes(32).toString("base64"), { mode: 0o600 });
  vi.stubEnv("LAB_WEB_SECRETS", dir);
  vi.stubEnv("LAB_WEB_AUTH_DB", join(dir, "data", "auth.db"));
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
  vi.stubEnv("LAB_WEB_PASS_KEY", labd.keyFile);
  forgetKey();
  vi.spyOn(viewers, "currentViewer").mockImplementation(async () => viewer);
  return () => rmSync(dir, { recursive: true, force: true });
}, 120000);
afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  forgetKey();
  await labd?.stop();
});

test("public terms and lending say the same thing", async () => {
  viewer = viewers.signedOut;
  const t = await terms();
  if (t?.kind !== "terms") throw new Error("No terms");
  expect(await loadLend("leave")).toMatchObject({ data: { signed_in: false, terms: { sha256: t.terms.sha256 } } });
});

test("only making a Lab token shows its value", async () => {
  viewer = await login(admin);
  const token = await me.makeToken("desk", "90");
  if (!("secret" in token) || !token.secret) throw new Error("No token");
  const a = await account("volunteer");
  if (!a || !("data" in a)) throw new Error("No account");
  expect(JSON.stringify(a).includes(token.secret)).toBe(false);
  expect(labd.said().includes(token.secret)).toBe(false);
  const id = a.data.account.tokens?.find((t) => t.name === "desk")?.id;
  if (!id) throw new Error("No token listed");
  expect(await me.renewToken(id)).toEqual({ done: true });
  expect(await me.revokeToken(id, false)).toHaveProperty("confirm");
  expect(await me.revokeToken(id, true)).toEqual({ done: true });
});

test("a Mac approval that has gone away is stale on both reads and writes", async () => {
  viewer = await login(admin);
  expect(await pending("expired")).toMatchObject({ kind: "stale" });
  expect(await approve("expired")).toMatchObject({ kind: "stale" });
});

test("the viewer's own forms reach labd", async () => {
  viewer = await login({ account: 2, handle: "grace" });
  expect(await mine("volunteer")).toMatchObject({ data: { mine: { lends: 0 } } });
  expect(await loadConfirm("confirm")).toMatchObject({ data: { handle: "grace" } });
  expect(await lend.checkCode("ABCD-2345")).toEqual({ refused: expect.stringMatching(/code/i) });
  expect(await macs.myMacAct("study-air", { act: "leave", body: { device_id: "enr-study" } })).toEqual({
    refused: expect.stringContaining("no role"),
  });
  expect(await macs.pressDone("gone")).toEqual({ refused: expect.stringContaining("grace") });
  expect(await peopleAct({ kind: "m-team", id: 2, handle: "grace" }, true, "")).toMatchObject({
    ok: false,
    sentence: expect.stringContaining("grace"),
  });
});

test("People refuses before a loading response, including a missing opened person", async () => {
  const { notFoundAhead } = await import("@/lib/not-found");
  viewer = await login(admin);
  expect(await notFoundAhead("/people", new URLSearchParams("open=1"), new Headers())).toBeUndefined();
  const { missingPerson } = await import("@/lib/people/ahead");
  expect(await missingPerson(new URLSearchParams("open=424242"), new Headers(), viewer)).toBe(true);
  expect(await missingPerson(new URLSearchParams("open=1"), new Headers(), viewer)).toBe(false);
  viewer = await login({ account: 2, handle: "grace" });
  expect(await missingPerson(new URLSearchParams(), new Headers(), viewer)).toBe(true);
});

test("People checks a missing opened person with the request's own session", async ({ onTestFinished }) => {
  const { notFoundAhead } = await import("@/lib/not-found");
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  onTestFinished(() => { vi.stubEnv("LAB_WEB_SIGN_IN", "off"); });
  const { ctx, user } = await browserUser(admin);
  const made = await ctx.internalAdapter.createSession(user.id);
  const mac = createHmac("sha256", ctx.secret).update(made.token).digest("base64");
  const cookie = `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${made.token}.${mac}`)}`;
  const from = new Headers({ cookie });
  viewer = viewers.signedOut;
  const missing = new URLSearchParams("open=424242");
  expect(await notFoundAhead("/people", missing, new Headers())).toBeUndefined();
  expect(await notFoundAhead("/people", missing, from)).toBe("lab");
  expect(await notFoundAhead("/people", new URLSearchParams("open=1"), from)).toBeUndefined();
});

async function browserUser(person: typeof admin) {
  const { auth } = await import("@/lib/auth/auth");
  const ctx = await (await auth()).$context;
  const store = ctx.internalAdapter;
  await login(person);
  const user = await store.createUser(
    { name: person.handle, email: `${person.account}@github.invalid`, emailVerified: false },
    { method: "oauth", oauth: { providerId: "github" } },
  );
  await store.linkAccount({ userId: user.id, providerId: "github", accountId: String(person.account) });
  return { ctx, user };
}

test("the owner ends one session, then labd cuts the rest", async ({ onTestFinished }) => {
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  onTestFinished(() => { vi.stubEnv("LAB_WEB_SIGN_IN", "off"); });
  const { ctx, user } = await browserUser({ account: 3, handle: "bob" });
  const store = ctx.internalAdapter;
  const session = async () => {
    const made = await store.createSession(user.id);
    return { signedIn: true as const, account: 3, session: made.id, sessionBegan: new Date(made.createdAt) };
  };
  const here = await session();
  const there = await session();
  const list = async () => {
    const result = await account("");
    if (!result || !("data" in result)) throw new Error("No account");
    return result.data.sessions;
  };
  viewer = await login(admin);
  expect(await me.endSession(there.session, true)).toEqual({ refused: "You have no such session." });
  viewer = here;
  expect(await list()).toEqual(
    expect.arrayContaining([expect.objectContaining({ here: true }), expect.objectContaining({ here: false })]),
  );
  expect(await me.endSession(there.session, false)).toHaveProperty("confirm");
  expect((await callLabd(there, "GET /api/me", {})).ok).toBe(true);
  expect(await me.endSession(there.session, true)).toEqual({ done: true });
  expect(await callLabd(there, "GET /api/me", {})).toMatchObject({ ok: false, refusal: { kind: "session ended" } });
  expect(await list()).toHaveLength(1);
  expect(await me.signOutEverywhere(false)).toHaveProperty("confirm");
  expect(await me.signOutEverywhere(true)).toEqual({ done: true });
  expect(await callLabd(here, "GET /api/me", {})).toMatchObject({ ok: false, refusal: { kind: "session ended" } });
  expect((await pollCuts()).ok).toBe(true);
  const { browsers } = await import("@/lib/people/browsers");
  expect(await browsers(here)).toEqual([]);
});

test("People sends every action as the viewer and refreshes the opened row", async () => {
  const target = { id: 4, handle: "hedy" };
  viewer = await login({ account: target.id, handle: target.handle });
  const actions: PeopleAct[] = [
    { kind: "mark", as: "invite" },
    ...(
      [
        "m-team",
        "m-team-remove",
        "maintainer",
        "maintainer-remove",
        "block",
        "unblock",
        "cap",
        "forget",
        "approve",
        "decline",
        "end-all",
      ] as const
    ).map((kind) => ({ kind, ...target })),
    { kind: "revoke", ...target, token: 1, name: "test" },
    { kind: "sign-out", ...target, signin: 1 },
    { kind: "end-lease", ...target, mac: "study-air" },
    { kind: "end-enrollment", ...target, mac: "study-air", device_id: "enr-study" },
  ];
  for (const act of actions) {
    expect(await peopleAct(act, true, "2"), act.kind).toMatchObject({
      ok: false,
      sentence: expect.stringContaining("hedy"),
    });
  }
  viewer = await login(admin);
  expect(await peopleAct({ kind: "m-team", ...target }, true, "")).toEqual({ ok: true, done: true });
  expect(await showPeople("/people", "4")).toMatchObject({
    data: { open: { kind: "M team", may_make_maintainer: true } },
  });
  expect(await peopleAct({ kind: "maintainer", ...target }, true, "")).toEqual({ ok: true, done: true });
  expect(await showPeople("/people", "4")).toMatchObject({
    data: { open: { kind: "Maintainer", may_remove_maintainer: true } },
  });
});

test("the account, lending and Mac forms keep the lab's answer", async () => {
  viewer = await login({ account: 5, handle: "edith" });
  const card: MyMacAct[] = [
    { act: "resume" },
    { act: "pause", body: {} },
    { act: "limit", body: {} },
    { act: "remove-limit" },
    { act: "window", body: { mode: "always" } },
    { act: "delete-report", report: "r1", body: {} },
    { act: "at-mac" },
  ];
  for (const a of card) {
    expect(await macs.myMacAct("study-air", a), a.act).toEqual({ refused: expect.stringContaining("edith") });
  }
  expect(await macs.setUpMacOS("study-air")).toEqual({ refused: expect.stringContaining("edith") });
  expect(await me.signMacOut(42, false)).toHaveProperty("refused");
  expect(await me.endAllAccess(false)).toHaveProperty("confirm");
  expect(await me.forget(false)).toHaveProperty("confirm");
  const page = await loadLend("");
  if (!page || !("data" in page) || !page.data.models?.length) throw new Error("No models");
  for (const accept of [me.acceptTerms, macs.acceptTerms]) {
    expect(await accept(page.data.terms.sha256)).toEqual({ refused: "None of your Macs is waiting for the lab's terms." });
    expect(await accept("0".repeat(64))).toEqual({
      refused: "The lab's terms changed again, so read the new terms before accepting.",
    });
  }
  expect(await lend.requestToLend(page.data.models[0].id, "", "")).toEqual({ done: true });
  expect(await lend.withdraw(false)).toHaveProperty("confirm");
  expect(await lend.withdraw(true)).toEqual({ done: true });
  const code = "ABCD-2345";
  expect(await lend.approve({ code, name: "study-air", accept_terms: page.data.terms.sha256 })).toHaveProperty(
    "refused",
  );
  expect(await lend.cancel(code)).toHaveProperty("refused");
});

test("labd's pages render for the viewer with accessible controls", async () => {
  const { default: People } = await import("@/app/(lab)/people/page");
  const { default: Account } = await import("@/app/(lab)/me/page");
  const { default: Lend } = await import("@/app/(lab)/lend/page");
  const { default: Confirm } = await import("@/app/(lab)/lend/confirm/page");
  const { default: Macs } = await import("@/app/(lab)/my-macs/page");
  const { default: Terms } = await import("@/app/(lab)/terms/page");
  const { default: Approval } = await import("@/app/(lab)/sign-in/mac/[id]/page");
  const { default: Home } = await import("@/app/(lab)/page");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { JSDOM } = await import("jsdom");
  const { axeViolations } = await import("./static-render");
  const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) };
  const check = async (page: Promise<React.ReactNode>, title: string) => {
    const html = renderToStaticMarkup(await page);
    const { window } = new JSDOM(
      `<!doctype html><html lang="en"><head><title>Lab</title></head><body>${html}</body></html>`,
      {
        runScripts: "outside-only",
        pretendToBeVisual: true,
      },
    );
    try {
      expect(window.document.querySelector("h1")?.textContent).toContain(title);
      expect(await axeViolations(window), title).toEqual([]);
    } finally {
      window.close();
    }
  };
  viewer = viewers.signedOut;
  const approval = () => Approval({ params: Promise.resolve({ id: "expired" }), searchParams: props.searchParams });
  await check(Home(props), "Omarchy Mac Lab");
  await check(Terms(), "Terms");
  await check(Lend(props), "Lend a Mac");
  for (const ask of [People, Account, Macs, Confirm]) await expect(ask(props)).rejects.toThrow("NEXT_REDIRECT");
  await expect(approval()).rejects.toThrow("NEXT_REDIRECT");
  const owner = await login(admin);
  const member = await login({ account: 6, handle: "ravi" });
  for (const role of ["no role", "M team", "Maintainer", "Admin"]) {
    const params = { id: "6" };
    if (role === "M team") expect((await callLabd(owner, "POST /api/people/{id}/m-team", { params })).ok).toBe(true);
    if (role === "Maintainer")
      expect((await callLabd(owner, "POST /api/people/{id}/maintainer", { params })).ok).toBe(true);
    viewer = role === "Admin" ? owner : member;
    if (role === "no role") await check(Home(props), "Omarchy Mac Lab");
    else {
      await expect(Home(props)).rejects.toThrow("NEXT_REDIRECT");
      await check(Home({ ...props, searchParams: Promise.resolve({ home: "1" }) }), "Omarchy Mac Lab");
    }
    if (role === "Admin" || role === "Maintainer") {
      await check(People({ ...props, searchParams: Promise.resolve({ open: "6" }) }), "People");
    } else await expect(People(props)).rejects.toThrow("404");
    await check(Account(props), role === "Admin" ? "@ada" : "@ravi");
    await check(Macs(props), "My Macs");
    await check(Lend(props), "Lend a Mac");
    await check(Confirm(props), "Confirm");
    await check(approval(), "Lab sign-in");
  }
}, 30000);

test("a person asks to lend again after a decline, then staff approve and end access", async () => {
  const person = { account: 7, handle: "vera" };
  const target = { id: person.account, handle: person.handle };
  const applicant = await login(person);
  const owner = await login(admin);
  const staff = async (action: PeopleAct, value = "", asks = true) => {
    viewer = owner;
    if (asks) expect(await peopleAct(action, false, value), action.kind).toMatchObject({ ok: true, confirm: expect.any(String) });
    const answer = await peopleAct(action, true, value);
    expect(answer, action.kind).toMatchObject({ ok: true, done: true });
    if (action.kind === "forget") expect(answer).toHaveProperty("replace", "/people");
  };
  for (const kind of ["decline", "approve"] as const) {
    viewer = applicant;
    const page = await loadLend("");
    if (!page || !("data" in page) || !page.data.models?.length) throw Error("No model");
    expect(await lend.requestToLend(page.data.models[0].id, "", "")).toEqual({ done: true });
    await staff({ kind, ...target }, "", false);
  }
  await staff({ kind: "cap", ...target }, "6", false);
  viewer = applicant;
  const made = await me.makeToken("desk", "90");
  if (!("secret" in made)) throw Error("No token");
  const mine = await account("");
  const token = mine && "data" in mine && mine.data.account.tokens?.find(t => t.name === "desk");
  if (!token) throw Error("Token missing from account");
  await staff({ kind: "revoke", ...target, token: token.id, name: token.name });
  await staff({ kind: "end-all", ...target });
  expect((await callLabd(applicant, "GET /api/me", {})).ok).toBe(false);
  viewer = await login(person);
  expect(await me.forget(false)).toHaveProperty("confirm");
  expect(await me.forget(true)).toMatchObject({ done: true });
  await staff({ kind: "forget", ...target });
});

test("Fleet Mine gives a team lender their own card", async () => {
  const owner = await login(admin);
  const params = { id: "8" };
  viewer = await login({ account: 8, handle: "linus" });
  expect((await callLabd(owner, "POST /api/people/{id}/m-team", { params })).ok).toBe(true);
  try {
    const { default: Fleet } = await import("@/app/(lab)/fleet/page");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(await Fleet({ params: Promise.resolve({}), searchParams: Promise.resolve({ show: "mine" }) }));
    expect(html.match(/id="mac-vol-air"/g)).toHaveLength(1);
    for (const text of ["Pause", "Limit to Qualification", "Leave", "macOS set-up"])
      expect(html.includes(text), text).toBe(true);
    expect(html).not.toContain("m1-pro");
    expect(html).not.toContain("terms-changed");
  } finally {
    await callLabd(owner, "POST /api/people/{id}/m-team/remove", { params, body: { confirm: true } });
  }
});

test("a lender changes only their own enrollment and confirms before leaving it", async () => {
  viewer = await login({ account: 8, handle: "linus" });
  const card = async () => {
    const page = await mine("");
    if (!page || !("data" in page)) throw Error("No cards");
    return page.data.mine.cards?.find(c => c.name === "vol-air");
  };
  const mac = await card();
  if (!mac) throw Error("The lender cannot see the Mac");
  const page = await terms();
  if (page?.kind !== "terms") throw Error("No terms");
  expect(await macs.acceptTerms(page.terms.sha256)).toMatchObject({ done: true });
  const send = (act: MyMacAct) => macs.myMacAct(mac.name, act);
  for (const [act, undo, mark] of [["pause", "resume", "paused_here"], ["limit", "remove-limit", "limited"]] as const) {
    expect(await send({ act, body: {} })).toHaveProperty("confirm");
    expect((await card())?.[mark]).toBeFalsy();
    expect(await send({ act, body: { confirm: true } })).toMatchObject({ done: true });
    expect((await card())?.[mark]).toBe(true);
    expect(await send({ act: undo })).toMatchObject({ done: true });
    expect((await card())?.[mark]).toBeFalsy();
  }
  expect(await send({ act: "window", body: { mode: "closed" } })).toMatchObject({ done: true });
  const setup = await macs.setUpMacOS(mac.name);
  expect("line" in setup && !!setup.line).toBe(true);
  const body = { device_id: mac.device_id };
  expect(await send({ act: "leave", body })).toHaveProperty("confirm");
  expect(await card()).toBeDefined();
  expect(await send({ act: "leave", body: { ...body, confirm: true } })).toMatchObject({ done: true });
  expect(await card()).toBeUndefined();
});
