import { describe, expect, test, vi } from "vitest";
import type { Called, Refusal } from "./client";
import { signedOut, type Viewer } from "./viewer";

// Where a page or a write is sent, in place of Next's own redirect and not-found.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));

const { forPage, forWrite } = await import("./answer");
const { setSessionStore } = await import("./sessions");

// The sessions the web deleted.
const deleted: string[] = [];
setSessionStore({ active: async () => false, applyCut: async () => {}, deleteSession: async (id) => void deleted.push(id) });

const person: Viewer = { signedIn: true, account: 1, session: "s", sessionBegan: new Date() };
const refused = (status: number, sentence = "why", passRefused = false): Refusal => ({
  kind: "refused",
  status,
  sentence,
  passRefused,
});
const no = (refusal: Refusal): Called<never> => ({ ok: false, refusal });

// What a page and a write do with each of labd's answers, for each viewer.
const cases: { says: string; refusal: Refusal; viewer: Viewer; page: string; write: string }[] = [
  { says: "session ended", refusal: { kind: "session ended" }, viewer: person, page: "redirect /sign-in?return=%2Fhere", write: "redirect /sign-in?return=%2Fhere" },
  { says: "Blocked", refusal: { kind: "blocked", sentence: "Blocked." }, viewer: person, page: "Blocked.", write: "Blocked." },
  { says: "pass not taken", refusal: refused(401, "not taken", true), viewer: person, page: "not taken", write: "not taken" },
  { says: "401 signed out", refusal: refused(401), viewer: signedOut, page: "redirect /sign-in?return=%2Fhere", write: "redirect /sign-in?return=%2Fhere" },
  { says: "403 signed out", refusal: refused(403), viewer: signedOut, page: "redirect /sign-in?return=%2Fhere", write: "redirect /sign-in?return=%2Fhere" },
  { says: "403 signed in", refusal: refused(403, "take a Lease first"), viewer: person, page: "not found", write: "take a Lease first" },
  { says: "404", refusal: refused(404, "no such Mac"), viewer: person, page: "not found", write: "no such Mac" },
  { says: "409", refusal: refused(409, "the Mac is leased"), viewer: person, page: "the Mac is leased", write: "the Mac is leased" },
  { says: "429", refusal: refused(429, "too many"), viewer: signedOut, page: "too many", write: "too many" },
  { says: "503", refusal: refused(503, "try again"), viewer: person, page: "try again", write: "try again" },
  { says: "nothing", refusal: { kind: "unreachable" }, viewer: person, page: "labd is not answering: try again in a moment.", write: "labd is not answering: try again in a moment." },
];

const outcome = async (fn: () => Promise<object>) => {
  try {
    return ((await fn()) as { sentence?: string }).sentence;
  } catch (e) {
    return (e as Error).message;
  }
};

describe("labd's answers, mapped once", () => {
  test.each(cases)("$says: a page and a write", async ({ says, refusal, viewer, page, write }) => {
    deleted.length = 0;
    expect(await outcome(() => forPage(no(refusal), viewer, "/here"))).toBe(page);
    expect(await outcome(() => forWrite(no(refusal), viewer, "/here"))).toBe(write);
    // Only a session that ended is deleted: the browser is signed out.
    expect(deleted).toEqual(says === "session ended" ? ["s", "s"] : []);
  });

  test("labd's data passes through", async () => {
    expect(await forPage({ ok: true, status: 200, data: 7 }, signedOut, "/")).toEqual({ data: 7 });
    expect(await forWrite({ ok: true, status: 200, data: 7 }, person, "/")).toEqual({ ok: true, data: 7 });
  });
});
