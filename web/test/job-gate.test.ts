import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { gate } from "@/lib/shell/gate";
import { setSessionStore } from "@/lib/labd/sessions";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/labd/client", () => ({ callLabd: read }));
vi.mock("@/lib/auth/session", () => ({ viewerOf: async () => ({ signedIn: true, session: "here" }) }));

test("a job refusal is missing, an outage reaches the page, an ended session returns to sign-in", async () => {
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  const deleted = vi.fn();
  setSessionStore({ active: async () => true, deleteSession: deleted, applyCut: async () => {} });
  const ask = (refusal: object) => {
    read.mockResolvedValueOnce({ ok: true, data: { signed_in: true, marks: {} } }).mockResolvedValueOnce({ ok: false, refusal });
    return gate(new NextRequest("https://lab.omarchy-mac.org/jobs/j-test"), new Headers());
  };
  try {
    for (const status of [403, 404]) expect(await ask({ kind: "refused", status })).toBe("missing");
    expect(await ask({ kind: "unreachable" })).toBeUndefined();
    expect(await ask({ kind: "refused", status: 503 })).toBeUndefined();
    const ended = await ask({ kind: "session ended" });
    expect(deleted).toHaveBeenCalledWith("here");
    expect(ended).toBeInstanceOf(Response);
    expect((ended as Response).headers.get("location")).toContain("/sign-in?return=%2Fjobs%2Fj-test");
  } finally {
    vi.unstubAllEnvs();
  }
});
