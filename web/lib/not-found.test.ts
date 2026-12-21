import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { notFoundAhead, playedRoutes, wiredRoutes } from "./not-found";

const web = join(import.meta.dirname, "..");

beforeEach(() => {
  vi.stubEnv("LAB_DOCS_DIR", join(web, "test", "fixtures", "docs"));
});

describe("what the proxy answers with the not-found page before any page renders", () => {
  test("every route that plays labd from fixtures, without LAB_WEB_FIXTURES=1", async () => {
    for (const value of ["", "0", "true", "yes"]) {
      vi.stubEnv("LAB_WEB_FIXTURES", value);
      for (const path of ["/terms", "/sign-in/mac/maintainer", "/sign-in/mac/signed-out", "/me", "/lend/confirm", "/results/reports/r1"]) {
        expect(await notFoundAhead(path), `${path} with "${value}"`).toBe("lab");
      }
    }
  });

  test("with fixtures, a lab sign-in address no fixture plays", async () => {
    vi.stubEnv("LAB_WEB_FIXTURES", "1");
    for (const path of ["/status", "/terms", "/sign-in/mac/maintainer", "/sign-in/mac/signed-out", "/me"]) {
      expect(await notFoundAhead(path), path).toBeUndefined();
    }
    for (const path of ["/sign-in/mac/0123456789abcdef", "/sign-in/mac/..%2fstatus%2fparts", "/sign-in/mac/Maintainer"]) {
      expect(await notFoundAhead(path), path).toBe("lab");
    }
  });

  test("the web's own sign-in, wherever the process signs people in, fixtures or none", async () => {
    for (const fixtures of ["", "1"]) {
      vi.stubEnv("LAB_WEB_FIXTURES", fixtures);
      vi.stubEnv("LAB_WEB_SIGN_IN", "on");
      expect(await notFoundAhead("/sign-in"), fixtures).toBeUndefined();
      vi.stubEnv("LAB_WEB_SIGN_IN", "off");
      expect(await notFoundAhead("/sign-in"), fixtures).toBe("lab");
    }
  });

  test("decides missing records and fixture choices before the page loads", async () => {
    vi.stubEnv("LAB_WEB_FIXTURES", "1");
    vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", "maintainer");
    vi.stubEnv("LAB_WEB_FIXTURE_STATE", "slow");
    for (const path of [
      "/builds/missing", "/builds/sets/missing", "/candidates/missing", "/macs/missing", "/jobs/999999",
      "/performance/missing/none", "/performance?set=missing", "/me?fixture=missing", "/my-macs?fixture=missing",
      "/lend?fixture=missing", "/lend/confirm?fixture=missing", "/results/compares", "/results/compares/missing",
      "/results/features/missing", "/results/models/missing", "/results/reports/missing",
    ]) {
      const [route, query] = path.split("?");
      expect(await notFoundAhead(route, new URLSearchParams(query)), path).toBe("lab");
    }
    for (const path of ["/jobs/1039", "/results/models/j314s", "/results/features/gpu", "/performance", "/lend/confirm"]) {
      expect(await notFoundAhead(path), path).toBeUndefined();
    }
    expect(await notFoundAhead("/results/compares", new URLSearchParams("as=maintainer"))).toBeUndefined();
  });

  test("hides pages refused to the viewer but preserves sign-in and errors", async () => {
    vi.stubEnv("LAB_WEB_FIXTURES", "1");
    vi.stubEnv("LAB_WEB_FIXTURE_STATE", "");
    for (const route of ["/boot", "/builds", "/fleet", "/jobs", "/macs/missing", "/people", "/releases"]) {
      vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", "no-role");
      expect(await notFoundAhead(route), route).toBe("lab");
      vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", "signed-out");
      expect(await notFoundAhead(route), route).toBeUndefined();
    }
    vi.stubEnv("LAB_WEB_FIXTURE_STATE", "error");
    expect(await notFoundAhead("/jobs/999999")).toBeUndefined();
  });

  test("sees changes made by the separately loaded page actions", async () => {
    vi.stubEnv("LAB_WEB_FIXTURES", "1");
    vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", "admin");
    vi.stubEnv("LAB_WEB_FIXTURE_STATE", "");
    vi.resetModules();
    const jobs = await import("@/app/(lab)/jobs/fixtures");
    const { playedActs } = await import("./results/played");
    try {
      const id = await jobs.retry("1045");
      expect(id).toBeTruthy();
      expect(await notFoundAhead(`/jobs/${id}`)).toBeUndefined();
      vi.resetModules();
      const reloaded = await import("@/app/(lab)/jobs/fixtures");
      const again = await reloaded.retry("1045");
      expect(again).toBeTruthy();
      expect(again).not.toBe(id);
      const report = "/results/reports/q4Xh2LmA9pRt";
      expect(await notFoundAhead(report)).toBeUndefined();
      playedActs.hidden.set("q4Xh2LmA9pRt", true);
      expect(await notFoundAhead(report)).toBe("lab");
    } finally {
      jobs.forget();
      playedActs.hidden.clear();
    }
  });

  test("leaves alone what is no played route: Home, the theme, Next's files, a path Next finds no page for", async () => {
    vi.stubEnv("LAB_WEB_FIXTURES", "");
    for (const path of ["/", "/status", "/theme", "/statuses", "/_next/static/chunks/a.js", "/no-such-page"]) {
      expect(await notFoundAhead(path), path).toBeUndefined();
    }
  });

  test("a docs page the docs do not have, and none they have", async () => {
    for (const path of ["/docs/no-such", "/docs/kernels/no-such", "/docs/kernels/boot-once/more", "/docs/kernels/..%2f..%2fnav.json", "/docs/%E0%A4%A"]) {
      expect(await notFoundAhead(path), path).toBe("docs");
    }
    for (const path of ["/docs", "/docs/", "/docs/kernels", "/docs/kernels/boot-once", "/docs/search"]) {
      expect(await notFoundAhead(path), path).toBeUndefined();
    }
  });

  test("names every route whose pages read fixtures, through any of the helpers that read them", () => {
    const lab = join(web, "app", "(lab)");
    const reads = (dir: string): boolean =>
      readdirSync(dir, { withFileTypes: true }).some((entry) =>
        entry.isDirectory()
          ? reads(join(dir, entry.name))
          : /@\/lib\/(fixtures|fixture-labd|results\/played)"|fixturesOn|FixturesOnly|test\/fixtures/.test(readFileSync(join(dir, entry.name), "utf8")),
      );
    const played = readdirSync(lab, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && reads(join(lab, entry.name)))
      .map((entry) => `/${entry.name}`);
    expect(played.length).toBeGreaterThan(0);
    expect([...playedRoutes, ...wiredRoutes].sort()).toEqual(played.sort());
  });

  test("a wired route asks labd, and reads its fixture only where fixtures are on", () => {
    const lab = join(web, "app", "(lab)");
    for (const route of wiredRoutes) {
      expect(playedRoutes, route).not.toContain(route);
      const data = readFileSync(join(lab, route.slice(1), "data.ts"), "utf8");
      expect(data, route).toMatch(/from "@\/lib\/labd\/client"/);
      expect(data, route).toMatch(/if \(fixturesOn\(\)\) \{/);
    }
  });
});
