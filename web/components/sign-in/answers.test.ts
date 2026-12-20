import { beforeEach, describe, expect, test, vi } from "vitest";
import { approve, load, readApproval, readPending } from "@/app/(lab)/sign-in/mac/[id]/data";

// labd's answers to the two calls of the page, as lab_signin.go gives them,
// and what the page makes of each: labd's own sentence, shown as it is.

const stale = "That lab sign-in address is stale or used. Run lab sign-in again.";

describe("reading a lab sign-in", () => {
  test("shows which Mac, which account and whether --replace was asked", () => {
    expect(
      readPending({ status: 200, body: { mac: "m2-max", account: "ravi", replace: true, expires: "2026-12-20T08:14:00Z" } }),
    ).toEqual({ kind: "pending", mac: "m2-max", account: "ravi", replace: true, expires: "2026-12-20T08:14:00Z" });
    expect(readPending({ status: 200, body: { mac: "vol-air", account: "grace", expires: "2026-12-20T08:14:00Z" } })).toMatchObject({
      kind: "pending",
      replace: false,
    });
  });

  test("says why another account may not approve it, in labd's words", () => {
    const said = "You are signed in as @edith, but lab sign-in was run as @ravi. Sign in as @ravi to approve it.";
    expect(readPending({ status: 403, body: `${said}\n` })).toEqual({ kind: "refused", sentence: said, signIn: false });
  });

  test("says an address used, past its time or never there is stale", () => {
    expect(readPending({ status: 404, body: `${stale}\n` })).toEqual({ kind: "stale", sentence: stale });
  });

  test("asks a person whose session ended to sign in again", () => {
    expect(readPending({ status: 401, refused: "session", body: "refused: the session has ended: sign in again\n" })).toEqual({
      kind: "refused",
      sentence: "Your session has ended: sign in again.",
      signIn: true,
    });
  });

  test("says a Blocked person is Blocked", () => {
    expect(readPending({ status: 403, refused: "blocked", body: "This GitHub account is blocked from Omarchy Mac Lab.\n" })).toEqual({
      kind: "refused",
      sentence: "This GitHub account is blocked from Omarchy Mac Lab.",
      signIn: false,
    });
  });

  test("says what it can of an answer it cannot read", () => {
    expect(readPending({ status: 200, body: { mac: "m2-max" } })).toEqual({
      kind: "refused",
      sentence: "The lab's answer could not be read. Run lab sign-in again.",
      signIn: false,
    });
    expect(readPending({ status: 200, body: { mac: "m2-max", account: "ravi", expires: "soon" } })).toMatchObject({ kind: "refused" });
    expect(readPending({ status: 500, body: "" })).toEqual({ kind: "dark" });
  });

  test("is Dark when labd cannot be reached", () => {
    expect(readPending("unreachable")).toEqual({ kind: "dark" });
  });
});

describe("approving a lab sign-in", () => {
  test("says the Mac is signed in, in labd's words", () => {
    const message = "m2-max is signed in as @ravi. Its runs are published as Verified runs.";
    expect(readApproval({ status: 200, body: { id: "x", expires: "2026-12-20T08:14:00Z", state: "done", handle: "ravi", verified: true, message } })).toEqual({
      kind: "done",
      message,
    });
  });

  test("shows each refusal as labd says it", () => {
    for (const [status, said] of [
      [409, "@ravi needs their own Lease on m2-max for lab sign-in: `lab lease m2-max`"],
      [409, "@grace's role in the lab changed while the request was on the way, and what it sent was not done. Nothing was changed."],
      [503, "m2-max did not answer within 20s: it may be off, asleep or out of reach. Nothing was changed."],
      [403, "You are signed in as @edith, but lab sign-in was run as @ravi. Sign in as @ravi to approve it."],
    ] as const) {
      expect(readApproval({ status, body: `${said}\n` }), said).toEqual({ kind: "refused", sentence: said, signIn: false });
    }
    expect(readApproval({ status: 403, refused: "blocked", body: "This GitHub account is blocked from Omarchy Mac Lab.\n" })).toEqual({
      kind: "refused",
      sentence: "This GitHub account is blocked from Omarchy Mac Lab.",
      signIn: false,
    });
  });

  test("says an address used meanwhile is stale, without claiming how it ended", () => {
    expect(readApproval({ status: 404, body: `${stale}\n` })).toEqual({ kind: "stale", sentence: stale });
  });

  test("asks a person whose session ended, before or during the approval, to sign in again", () => {
    for (const body of ["refused: the session has ended: sign in again\n", "the session has ended, and what it sent was not done. Nothing was changed.\n"]) {
      expect(readApproval({ status: 401, refused: "session", body })).toEqual({
        kind: "refused",
        sentence: "Your session has ended, so nothing was signed in: sign in again.",
        signIn: true,
      });
    }
  });

  test("does not claim to know how it ended when labd could not be asked", () => {
    for (const answer of ["unreachable", { status: 502, body: "" }] as const) {
      expect(readApproval(answer)).toEqual({ kind: "unknown" });
    }
  });

  test("takes a done answer it cannot read as unknown, never as done", () => {
    expect(readApproval({ status: 200, body: { state: "refused", message: "no" } })).toEqual({ kind: "unknown" });
  });
});

describe("the page's data, from fixtures until the web calls labd", () => {
  beforeEach(() => {
    vi.stubEnv("LAB_WEB_FIXTURES", "1");
  });

  test("is not found, and approves nothing, at an address it has no fixture for", async () => {
    for (const id of ["0123456789abcdef", "__proto__", "../terms/terms", "..", ""]) {
      expect(await load(id), id).toBeUndefined();
      expect(await approve(id), id).toBeUndefined();
    }
  });

  test("reads nothing, plays no viewer and approves nothing without LAB_WEB_FIXTURES=1", async () => {
    for (const value of ["", "0", "true"]) {
      vi.stubEnv("LAB_WEB_FIXTURES", value);
      expect(await load("maintainer")).toBeUndefined();
      expect(await load("signed-out")).toBeUndefined();
      expect(await approve("maintainer")).toBeUndefined();
    }
  });

  test("plays a signed-out viewer only where a fixture says so", async () => {
    expect(await load("signed-out")).toEqual({ kind: "signed out" });
    expect(await approve("signed-out")).toEqual({ kind: "stale", sentence: stale });
  });

  test("reads a fixture's answers", async () => {
    expect(await load("maintainer")).toMatchObject({ kind: "pending", mac: "m2-max", account: "ravi", replace: true });
    expect(await approve("no-lease")).toMatchObject({ kind: "refused", sentence: expect.stringContaining("needs their own Lease") });
    expect(await load("dark")).toEqual({ kind: "dark" });
  });
});
