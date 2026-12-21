import { generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { type FakeLabd, fakeLabd } from "../../test/fake-labd";
import { routes } from "./contract";
import { forgetKey } from "./pass";
import { setSessionStore } from "./sessions";
import { relay, relayedRoute } from "./relay";
import { signedOut, type Viewer } from "./viewer";

let labd: FakeLabd;

beforeAll(async () => {
  labd = await fakeLabd();
  process.env.LAB_WEB_LABD_SOCKET = labd.socket;
});

afterAll(async () => {
  delete process.env.LAB_WEB_LABD_SOCKET;
  await labd.stop();
});

beforeEach(() => {
  labd.seen.length = 0;
  labd.answer((_, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Set-Cookie", "labd=1");
    res.setHeader("X-Log-Offset", "12");
    res.end("[]");
  });
});

test("the relay passes on exactly the routes the contract marks for it", () => {
  const marked = Object.entries(routes)
    .filter(([, r]) => r.relay)
    .map(([route]) => route);
  expect(marked.length).toBeGreaterThan(10);
  expect(marked.every((r) => r.startsWith("GET "))).toBe(true);
  expect(relayedRoute("/api/devices")).toBe("GET /api/devices");
  expect(relayedRoute("/api/devices/m1")).toBe("GET /api/devices/{name}");
  expect(relayedRoute("/api/jobs/7/files/logs/a.txt")).toBe("GET /api/jobs/{id}/files/{name...}");
  expect(relayedRoute("/api/builds/3/log")).toBe("GET /api/builds/{id}/log");
  for (const refused of [
    "/api/perf/macs",
    "/api/people", // a route the web calls, not marked for the relay
    "/api/status", // open to anyone, and still not the relay's
    "/api/stream", // the live stream is /live's
    "/api/devices/m1/lease",
    "/api/devices/",
    "/api/devices//leases",
    "/api/devices/../people",
    "/api/devices/%2e%2e/leases",
    "/api/devices/a%2Fb/leases",
    "/api/builds/3/files/a/b",
    "/api/jobs/7/files/",
    "/api/jobs/7/files/a/../../x",
    "/healthz",
    "/",
  ]) {
    expect(relayedRoute(refused), refused).toBeUndefined();
  }
});

test("a route outside the list never reaches labd", async () => {
  for (const path of ["/relay/api/perf/macs", "/relay/api/people", "/relay/api/devices/m1/reset", "/api/devices", "/relayapi/devices"]) {
    const res = await relay(signedOut, path, "", new Headers());
    expect(res.status, path).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  }
  expect(labd.seen).toHaveLength(0);
});

test("a relayed read is the viewer's alone: private, no-store, and nothing of labd's but what the contract names", async () => {
  const res = await relay(signedOut, "/relay/api/builds/3/log", "?offset=4", new Headers({ "CF-Connecting-IP": "203.0.113.5" }));
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("[]");
  expect(labd.seen.map((s) => `${s.method} ${s.url}`)).toEqual(["GET /api/builds/3/log?offset=4"]);
  expect(labd.seen[0].headers["x-lab-client-ip"]).toBe("203.0.113.5");
  expect(labd.seen[0].headers["x-lab-web-pass"]).toBeUndefined();
  expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  expect(res.headers.get("Content-Security-Policy")).toBe("sandbox; default-src 'none'; frame-ancestors 'none'");
  expect(res.headers.get("X-Log-Offset")).toBe("12");
  expect(res.headers.get("Set-Cookie")).toBeNull();
});

test("a download resumes through the relay: its range goes to labd and labd's partial answer comes back", async () => {
  labd.answer((seen, res) => {
    if (seen.headers.range !== "bytes=4-" || seen.headers["if-range"] !== '"v1"') {
      res.end("all of it");
      return;
    }
    res.statusCode = 206;
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Range", "bytes 4-8/9");
    res.setHeader("Content-Disposition", 'attachment; filename="dmesg.txt"');
    res.setHeader("ETag", '"v1"');
    res.end("of it");
  });
  const res = await relay(
    signedOut,
    "/relay/api/jobs/7/files/logs/dmesg.txt",
    "",
    new Headers({ Range: "bytes=4-", "If-Range": '"v1"', Cookie: "web=secret" }),
  );
  expect(res.status).toBe(206);
  expect(await res.text()).toBe("of it");
  expect(res.headers.get("Content-Range")).toBe("bytes 4-8/9");
  expect(res.headers.get("Accept-Ranges")).toBe("bytes");
  expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="dmesg.txt"');
  expect(res.headers.get("ETag")).toBe('"v1"');
  expect(labd.seen[0].headers.cookie).toBeUndefined();
});

test("labd's refusal reaches the browser with what it can do about it, and never the pass", async () => {
  labd.answer((_, res) => {
    res.statusCode = 401;
    res.setHeader("X-Lab-Pass-Refused", "session");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("refused: the session has ended: sign in again\n");
  });
  const dir = mkdtempSync("/tmp/relay-key-");
  writeFileSync(`${dir}/k`, generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }));
  chmodSync(`${dir}/k`, 0o600);
  process.env.LAB_WEB_PASS_KEY = `${dir}/k`;
  forgetKey();
  const person: Viewer = { signedIn: true, account: 5, session: "s5", sessionBegan: new Date() };
  const deleted: string[] = [];
  setSessionStore({ active: async () => false, applyCut: async () => {}, deleteSession: async (id) => void deleted.push(id) });
  const res = await relay(person, "/relay/api/devices", "", new Headers());
  const body = await res.text();
  delete process.env.LAB_WEB_PASS_KEY;
  forgetKey();
  rmSync(dir, { recursive: true, force: true });
  expect(res.status).toBe(401);
  expect(res.headers.get("X-Lab-Pass-Refused")).toBe("session");
  // The session labd says has ended is deleted: the browser is signed out.
  expect(deleted).toEqual(["s5"]);
  const pass = labd.seen[0].headers["x-lab-web-pass"] as string;
  expect(pass).toMatch(/\./);
  expect(body).not.toContain(pass);
  expect([...res.headers.values()].join("\n")).not.toContain(pass);
});

test("labd not there is said, not thrown", async () => {
  process.env.LAB_WEB_LABD_SOCKET = "/tmp/no-such-labd.sock";
  const res = await relay(signedOut, "/relay/api/devices", "", new Headers());
  process.env.LAB_WEB_LABD_SOCKET = labd.socket;
  expect(res.status).toBe(503);
  expect(await res.text()).toMatch(/labd is not answering/);
});

test("the relay's route answers GET alone", async () => {
  const route = await import("@/app/relay/[...path]/route");
  expect(Object.keys(route).sort()).toEqual(["GET", "HEAD", "OPTIONS"]);
  for (const method of ["HEAD", "OPTIONS"] as const) {
    const res = await route[method]();
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  }
});
