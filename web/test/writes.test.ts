// Every write to the web passes one check of its origin, in front of every
// route (proxy.ts, lib/origin.ts): a server action, a form's post and any
// route that takes a method other than GET.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { originAllows } from "@/lib/origin";
import * as proxyModule from "@/proxy";

const web = join(import.meta.dirname, "..");
const writes = ["POST", "PUT", "PATCH", "DELETE"];

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx|js|mjs)$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}

// A path a file of app/ answers at: its folders, a dynamic segment filled in,
// and route groups left out.
function pathOf(file: string): string {
  const folders = relative(join(web, "app"), file).split(sep).slice(0, -1);
  const path = folders
    .filter((f) => !/^\(.*\)$/.test(f))
    .map((f) => (f.startsWith("[") ? "x" : f))
    .join("/");
  return `/${path}`;
}

// Every place of the web that takes a write: each method a route's module
// exports other than GET, HEAD and OPTIONS, however it exports it, and each
// page, and each module of server actions, whose actions are posted to a
// page's own path.
async function writingPlaces(): Promise<{ method: string; path: string; action: boolean }[]> {
  const places = [];
  for (const file of files(join(web, "app"))) {
    if (/\/route\.(ts|js|mjs)$/.test(file)) {
      const exported = Object.keys(await import(file));
      for (const method of exported.filter((name) => /^[A-Z]+$/.test(name) && !["GET", "HEAD", "OPTIONS"].includes(name))) {
        places.push({ method, path: pathOf(file), action: false });
      }
    }
    if (/\/page\.tsx?$/.test(file) || /^["']use server["']/m.test(readFileSync(file, "utf8"))) {
      places.push({ method: "POST", path: pathOf(file), action: true });
    }
  }
  return places;
}

const ask = (method: string, path: string, headers: Record<string, string>, action = false) =>
  proxyModule.proxy(
    new NextRequest(`https://lab.omarchy-mac.org${path}`, {
      method,
      headers: { host: "lab.omarchy-mac.org", ...(action ? { "Next-Action": "0123abcd" } : {}), ...headers },
    }),
  );

afterEach(() => vi.unstubAllEnvs());

describe("the check of a write's origin", () => {
  test("takes a write from its own address on this machine in development, and nowhere else", () => {
    const own = [
      { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" },
      { host: "localhost:3000", origin: "http://localhost:3000" },
    ];
    const others = [
      { host: "127.0.0.1:3000", origin: "https://evil.example" },
      { host: "127.0.0.1:3000", origin: "http://127.0.0.1:4000" },
      { host: "evil.example:3000", origin: "http://evil.example:3000" },
      { host: "127.0.0.1:3000", origin: "null" },
      { origin: "http://127.0.0.1:3000" },
    ] as Record<string, string>[];
    vi.stubEnv("NODE_ENV", "development");
    for (const h of own) expect(originAllows("POST", new Headers(h)), h.host).toBe(true);
    for (const h of others) expect(originAllows("POST", new Headers(h)), JSON.stringify(h)).toBe(false);
    vi.stubEnv("NODE_ENV", "production");
    for (const h of [...own, ...others]) expect(originAllows("POST", new Headers(h)), JSON.stringify(h)).toBe(false);
  });

  test("takes a write only from a page of the Lab address", () => {
    const h = (o: Record<string, string>) => new Headers(o);
    expect(originAllows("POST", h({ origin: "https://lab.omarchy-mac.org" }))).toBe(true);
    expect(originAllows("POST", h({ "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(originAllows("POST", h({ origin: "null", "sec-fetch-site": "same-origin" }))).toBe(true);
    const refusals: Record<string, string>[] = [
      { origin: "https://evil.example" },
      { origin: "https://docs.omarchy-mac.org" },
      { origin: "http://lab.omarchy-mac.org" },
      { origin: "https://lab.omarchy-mac.org.evil.example" },
      { origin: "null" },
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      {},
    ];
    for (const refused of refusals) {
      for (const method of writes) expect(originAllows(method, h(refused)), JSON.stringify(refused)).toBe(false);
    }
    for (const method of ["GET", "HEAD", "OPTIONS"]) expect(originAllows(method, h({ origin: "https://evil.example" }))).toBe(true);
  });

  test("stands in front of every route: the proxy has no matcher to leave a path out", () => {
    expect("config" in proxyModule).toBe(false);
  });

  test("refuses a cross-site write to every server action and writing route of the web", async () => {
    const places = await writingPlaces();
    expect(places.some((p) => p.path === "/status" && p.action)).toBe(true);
    for (const { method, path, action } of places) {
      const crossSite: Record<string, string>[] = [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }, {}];
      for (const cross of crossSite) {
        const res = await ask(method, path, cross, action);
        expect(res.status, `${method} ${path} ${JSON.stringify(cross)}`).toBe(403);
        expect(res.headers.get("x-middleware-next")).toBeNull();
      }
      expect((await ask(method, path, { origin: "https://lab.omarchy-mac.org" }, action)).status).not.toBe(403);
    }
  });
});
