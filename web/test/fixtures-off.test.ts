// Without LAB_WEB_FIXTURES=1 the pages that read fixtures read none and play
// nobody: every one is "not found", every write is refused as labd refuses a
// route it hides, whoever the environment names.
import { afterEach, describe, expect, test, vi } from "vitest";
import { cancel, load as loadBuild, moreLog } from "@/app/(lab)/builds/[id]/data";
import { load as loadBuilds } from "@/app/(lab)/builds/data";
import { load as loadSet } from "@/app/(lab)/builds/sets/[name]/data";
import { load as loadSets } from "@/app/(lab)/builds/sets/data";
import { load as loadBoot, submit } from "@/app/(lab)/boot/data";
import { load as loadCandidate } from "@/app/(lab)/candidates/[set]/data";
import { load as loadCandidates } from "@/app/(lab)/candidates/data";
import { act, load as loadPeople } from "@/app/(lab)/people/data";
import { load as loadReleases, promote, verdict } from "@/app/(lab)/releases/data";
import { type Called, fixture, fixtureState, fixtureViewer, forPage, playedOnly } from "@/lib/fixture-labd";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("without LAB_WEB_FIXTURES=1", () => {
  for (const on of [undefined, "", "true", "0"]) {
    test(`(set to ${JSON.stringify(on)}) every page is not found, and nobody is played`, async () => {
      vi.stubEnv("LAB_WEB_FIXTURES", on);
      vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", "admin");
      vi.stubEnv("LAB_WEB_FIXTURE_STATE", "empty");
      expect(fixtureViewer()).toBe("signed-out");
      expect(fixtureState()).toBe("");
      expect(playedOnly).toThrow("not found");
      expect(await fixture("people", "people")).toBeUndefined();
      const loads: Promise<Called<unknown>>[] = [
        loadPeople({ viewer: "admin" }),
        loadBuilds({ viewer: "admin" }),
        loadBuild({ viewer: "admin", id: "b1220-084112-7c3e" }),
        loadSets({ viewer: "admin" }),
        loadSet({ viewer: "admin", name: "aurora-7.2-rc3" }),
        loadCandidates({ viewer: "admin" }),
        loadCandidate({ viewer: "admin", set: "aurora-7.2-rc3" }),
        loadReleases({ viewer: "admin", open: "2026.12.1" }),
        loadBoot({ viewer: "admin" }),
      ];
      for (const called of await Promise.all(loads)) {
        expect(called).toEqual({ ok: false, status: 404, sentence: "Not found." });
        expect(() => forPage(called, "admin", "/")).toThrow("not found");
      }
      const writes = [
        act("admin", { kind: "block", id: 1003, handle: "grace" }, "", true),
        cancel("admin", "b1220-084112-7c3e", true),
        moreLog("admin", "b1220-084112-7c3e", 0),
        verdict("admin", "2026.12.1", "revoked", "why", true),
        promote("admin", "2026.12.1", "m4-max", true),
        submit("admin", { device: "m4-max", holder: "hedy" }),
      ];
      for (const said of await Promise.all(writes)) expect(said).toMatchObject({ ok: false, status: 404 });
    });
  }
});
