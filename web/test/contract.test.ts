// The web's types of labd's API are the contract's: a change to
// api/openapi.yaml that is not written into lib/labd/contract.ts again stops
// the web's build.

import { parse } from "yaml";
import { pages } from "./walk";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test, vi } from "vitest";

const web = join(import.meta.dirname, "..");
const contract = join(web, "..", "api", "openapi.yaml");
const dir = mkdtempSync(join(tmpdir(), "contract-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Each test starts node once or more: a slow runner outlasts the default 5 s.
vi.setConfig({ testTimeout: 30_000 });

const script = (...args: string[]) =>
  spawnSync(process.execPath, [join(web, "scripts", "contract.mjs"), ...args], { encoding: "utf8" });

function changed(name: string, from: string, to: string): string {
  const text = readFileSync(contract, "utf8");
  expect(text).toContain(from);
  const path = join(dir, name);
  writeFileSync(path, text.replace(from, to));
  return path;
}

test("lib/labd/contract.ts is what the contract makes", () => {
  const ran = script("--check");
  expect(ran.stderr).toBe("");
  expect(ran.status).toBe(0);
});

test("the build and the typecheck check it first", () => {
  const { scripts } = JSON.parse(readFileSync(join(web, "package.json"), "utf8"));
  expect(scripts.build).toMatch(/^node scripts\/contract\.mjs --check && /);
  expect(scripts.typecheck).toMatch(/^node scripts\/contract\.mjs --check && /);
});

test("a contract changed and not written again fails the check", () => {
  for (const path of [
    changed("member.yaml", "        looked:\n          type: string\n", "        looked:\n          type: integer\n"),
    changed("route.yaml", "  /api/status:\n", "  /api/status-now:\n"),
    changed("relay.yaml", "      x-lab-credential: either\n      x-lab-relay: true\n", "      x-lab-credential: either\n"),
    changed("query-type.yaml", "        - name: offset\n          in: query\n          schema:\n            type: string\n", "        - name: offset\n          in: query\n          schema:\n            type: integer\n"),
    changed("query-required.yaml", "        - name: offset\n          in: query\n", "        - name: offset\n          in: query\n          required: true\n"),
    changed("words.yaml", "The lab's parts as labd last saw them", "The lab's parts as labd saw them last"),
  ]) {
    const ran = script("--check", "--contract", path);
    expect(ran.status, path).toBe(1);
    expect(ran.stderr).toMatch(/run `pnpm --filter web contract`/);
  }
});

test("a parameter's type and whether it is required are the contract's", () => {
  for (const [path, want] of [
    [changed("type.yaml", "        - name: offset\n          in: query\n          schema:\n            type: string\n", "        - name: offset\n          in: query\n          schema:\n            type: integer\n"), /offset\?: number;/],
    [changed("required.yaml", "        - name: offset\n          in: query\n", "        - name: offset\n          in: query\n          required: true\n"), /offset: string;/],
  ] as const) {
    const out = `${path}.ts`;
    expect(script("--contract", path, "--out", out).status).toBe(0);
    expect(readFileSync(out, "utf8")).toMatch(want);
  }
});

test("a part of a schema the script does not read is refused, not guessed at", () => {
  const path = changed("enum.yaml", "        looked:\n          type: string\n", "        looked:\n          type: string\n          enum: [a]\n");
  const ran = script("--contract", path, "--out", join(dir, "out.ts"));
  expect(ran.status).toBe(1);
  expect(ran.stderr).toMatch(/"enum" is no part of a schema/);
});

test("each page labd served leads to a page in the walk, a control or the deletion confirmation", () => {
  const rows: { route: string; page: string }[] = parse(readFileSync(contract, "utf8"))["x-lab-pages"];
  const paths = pages.filter(([, access]) => access.includes("shown")).map(([path]) => path.split("?")[0]);
  for (const { route, page } of rows) {
    expect(page.trim(), route).not.toBe("");
    if (page.startsWith("labd keeps")) {
      expect(route).toMatch(/^(GET|POST) \/reports\/\{id\}(?:\/deletion)?$/);
      continue;
    }
    if (route.startsWith("POST ")) {
      expect(page, route).toContain(" · ");
      continue;
    }
    const target = route === "GET /my-macs/{name}" ? "/my-macs" : page.split(",")[0];
    const pattern = new RegExp("^" + target.replace(/\{[^}]+\}/g, "[^/]+") + "$");
    expect(paths.some(path => pattern.test(path)), route + " → " + target).toBe(true);
  }
});
