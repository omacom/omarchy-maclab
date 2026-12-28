import { expect, test, vi } from "vitest";
import { handle } from "./handler";

const { answer, start } = vi.hoisted(() => {
  const answer = vi.fn();
  return { answer, start: vi.fn(async () => ({ handler: answer })) };
});
vi.mock("./auth", () => ({ auth: start }));

test("a refused sign-out never redirects as though it worked", async () => {
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  try {
    answer.mockResolvedValueOnce(new Response(null, { status: 429 }));
    const out = await handle(new Request("https://lab.omarchy-mac.org/auth/sign-out", { method: "POST" }), "/sign-out");
    expect(out.status).toBe(503);
    expect(out.headers.has("location")).toBe(false);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await out.text()).toContain("Sign out everywhere");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a failed session lookup cannot turn into a successful sign-out on a second start", async () => {
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  try {
    start.mockRejectedValueOnce(new Error("no store"));
    answer.mockResolvedValueOnce(new Response(null, { status: 200 }));
    const request = new Request("https://lab.omarchy-mac.org/auth/sign-out", {
      method: "POST", headers: { cookie: "__Secure-lab.session_token=a.b" },
    });
    const out = await handle(request, "/sign-out");
    expect(out.status).toBe(503);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await out.text()).toContain("session may still be active");
  } finally {
    vi.unstubAllEnvs();
  }
});
