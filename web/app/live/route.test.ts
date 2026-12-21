import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { beforeEach, expect, test, vi } from "vitest";
import { currentViewer } from "@/lib/labd/viewer";
import { callLabd, openLabd } from "@/lib/labd/client";
import { sessionStore, setSessionStore, signOut } from "@/lib/labd/sessions";
import { GET } from "./route";

vi.mock("@/lib/auth/auth", () => ({ auth: async () => ({}) }));
vi.mock("@/lib/labd/viewer", () => ({ currentViewer: vi.fn() }));
vi.mock("@/lib/labd/client", () => ({ webItself: {}, passRefusedHeader: "x-lab-pass-refused", openLabd: vi.fn(), callLabd: vi.fn() }));
const viewer = { signedIn: true, session: "one", account: 1, sessionBegan: new Date(0) } as const;
const request = () => new Request("http://localhost/live");
let present: boolean;

beforeEach(() => {
  present = true;
  vi.mocked(currentViewer).mockResolvedValue(viewer);
  vi.mocked(callLabd).mockResolvedValue({ ok: false, refusal: { kind: "unreachable" } });
  setSessionStore({
    active: async (id) => id === viewer.session && present,
    applyCut: async () => { present = false; },
    deleteSession: async () => { present = false; },
  });
});

function stream() {
  const answer = new IncomingMessage(new Socket());
  answer.statusCode = 200;
  answer.push(Buffer.from(": first\n\n"));
  return answer;
}

for (const [name, end] of Object.entries({
  signOut: () => signOut(viewer.session),
  cut: () => sessionStore().applyCut({ account: 1, at: new Date(), erase: false }),
})) {
  test.each(["before", "during"])("an end %s the held labd call prevents even the first byte: " + name, async (when) => {
    const held = Promise.withResolvers<IncomingMessage>();
    const asked = Promise.withResolvers<void>();
    vi.mocked(openLabd).mockImplementationOnce(() => { asked.resolve(); return held.promise; });
    const stale = Promise.withResolvers<typeof viewer>();
    vi.mocked(currentViewer).mockReturnValueOnce(stale.promise);
    const pending = GET(request());
    if (when === "before") await end();
    stale.resolve(viewer);
    await asked.promise;
    if (when === "during") await end();
    const answer = stream();
    held.resolve(answer);
    const response = await pending;
    expect(response.status).toBe(401);
    expect(response.body).toBeNull();
    expect(answer.destroyed).toBe(true);
  });
}

test("no opening while the failed end notification is pending", async () => {
  const held = Promise.withResolvers<void>();
  vi.mocked(callLabd).mockImplementationOnce(async () => {
    await held.promise;
    return { ok: false, refusal: { kind: "unreachable" } };
  });
  const pending = signOut(viewer.session);
  vi.mocked(openLabd).mockResolvedValue(stream());
  try {
    expect((await GET(request())).status).toBe(401);
  } finally {
    held.resolve();
    await pending;
  }
});

test("sign-out while the final store read is pending overrides its stale answer", async () => {
  const reading = Promise.withResolvers<void>();
  const held = Promise.withResolvers<boolean>();
  setSessionStore({
    active: async () => { reading.resolve(); return held.promise; },
    deleteSession: async () => {},
    applyCut: async () => {},
  });
  const answer = stream();
  vi.mocked(openLabd).mockResolvedValueOnce(answer);
  const pending = GET(request());
  await reading.promise;
  await signOut(viewer.session);
  held.resolve(true);
  const response = await pending;
  expect(response.status).toBe(401);
  expect(response.body).toBeNull();
});

test("more refusals than the session limit still leave room for a stream", async () => {
  for (let i = 0; i < 25; i++) {
    const refused = new IncomingMessage(new Socket());
    refused.statusCode = 403;
    vi.mocked(openLabd).mockResolvedValueOnce(refused);
    expect((await GET(request())).status).toBe(403);
  }
  const answer = stream();
  vi.mocked(openLabd).mockResolvedValueOnce(answer);
  try {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(new TextDecoder().decode((await response.body!.getReader().read()).value)).toBe(": first\n\n");
  } finally {
    answer.destroy();
  }
});

test("a closed answer leaves room for another opening, with 24 per session and 256 overall", async () => {
  setSessionStore({
    active: async () => true,
    deleteSession: async () => {},
    applyCut: async () => {},
  });
  vi.mocked(openLabd).mockImplementation(async () => stream());
  const closed = stream();
  closed.destroy();
  await new Promise((resolve) => closed.once("close", resolve));
  vi.mocked(openLabd).mockResolvedValueOnce(closed);
  expect((await GET(request())).status).toBe(503);
  const stop = new AbortController();
  const open = () => GET(new Request(request(), { signal: stop.signal }));
  try {
    const capacity = () => GET(new Request(request().url + "?capacity"));
    expect((await capacity()).status).toBe(204);
    for (let i = 0; i < 256; i++) {
      const session = String(Math.floor(i / 24));
      vi.mocked(currentViewer).mockResolvedValue({ ...viewer, session });
      expect((await open()).status).toBe(200);
      if (i === 23) {
        expect((await open()).status).toBe(429);
        expect((await capacity()).status).toBe(429);
      }
    }
    expect((await open()).status).toBe(429);
  } finally {
    stop.abort();
  }
});

test("an expired session ends its stream even when the poll is waiting for labd", async () => {
  vi.useFakeTimers();
  const held = Promise.withResolvers<void>();
  vi.mocked(callLabd).mockImplementationOnce(async () => {
    await held.promise;
    return { ok: false, refusal: { kind: "unreachable" } };
  });
  const answer = stream();
  vi.mocked(openLabd).mockResolvedValueOnce(answer);
  try {
    const { startSignIn } = await import("@/lib/auth/start");
    startSignIn();
    await vi.advanceTimersByTimeAsync(0);
    expect((await GET(request())).status).toBe(200);
    present = false;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(answer.destroyed).toBe(true);
  } finally {
    held.resolve();
    vi.useRealTimers();
  }
});

test("a reader held still bounds queued bytes and loses its relay after 45 seconds", async () => {
  vi.useFakeTimers();
  const answer = stream();
  let written = 0;
  answer._read = () => {
    if (written >= 1024 * 1024) return;
    written += 16384;
    answer.push(Buffer.alloc(16384));
  };
  vi.mocked(openLabd).mockResolvedValueOnce(answer);
  try {
    const response = await GET(request());
    const reader = response.body!.getReader();
    await reader.read();
    await vi.advanceTimersByTimeAsync(1000);
    expect(written).toBeLessThanOrEqual(256 * 1024);
    expect(answer.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(44_000);
    expect(answer.destroyed).toBe(true);
  } finally {
    answer.destroy();
    vi.useRealTimers();
  }
});
