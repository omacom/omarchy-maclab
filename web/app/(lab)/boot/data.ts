// Boot a kernel, from labd: what the form offers this viewer (GET /api/boot,
// ticket 174's: the Macs a job of theirs runs on now, the tests, whether they
// may build from GitHub or crash a Mac), and the job it queues (POST
// /api/jobs). labd is played from web/test/fixtures/boot/ until the labd
// client (ticket 143) asks the real one.

import {
  answer,
  type Called,
  type FixtureState,
  fixtureState,
  fixtureViewer,
  me,
  type ViewerKind,
} from "@/lib/fixture-labd";
import type { BootData, Job, JobSpec } from "@/lib/shapes";
import admin from "@/test/fixtures/boot/boot.admin.json";
import adminNone from "@/test/fixtures/boot/boot.admin.none.json";
import maintainer from "@/test/fixtures/boot/boot.maintainer.json";
import mTeam from "@/test/fixtures/boot/boot.m-team.json";
import mTeamNone from "@/test/fixtures/boot/boot.m-team.none.json";
import refusals from "@/test/fixtures/boot/refusals.json";

// Who labd answers the form and a job (x-lab-viewers).
export const mTeamUp: readonly ViewerKind[] = ["m-team", "maintainer", "admin"];

const offered: Record<string, BootData> = { "m-team": mTeam, maintainer, admin };
const none: Record<string, BootData> = { "m-team": mTeamNone, maintainer: { ...maintainer, Macs: [] }, admin: adminNone };

export async function load({
  viewer = fixtureViewer(),
  mac = "",
  sha = "",
  state = fixtureState(),
}: { viewer?: ViewerKind; mac?: string; sha?: string; state?: FixtureState } = {}): Promise<Called<BootData>> {
  return answer(
    viewer,
    mTeamUp,
    () => {
      const data = (state === "empty" ? none : offered)[viewer];
      const macs = data.Macs ?? [];
      const known = macs.some((m) => m.Name === mac);
      const chosen = known ? mac : (macs[0]?.Name ?? "");
      return {
        ...data,
        Mac: mac,
        SHA: sha,
        Macs: macs.map((m) => ({ ...m, Chosen: !(mac && !known) && m.Name === chosen })),
        Unchosen: !!mac && !known && macs.length > 0,
        NotOffered: mac && !known ? `${mac} is leased by someone else` : "",
        GuideMac: (mac && !known) || !chosen ? "MAC" : chosen,
      };
    },
    state,
  );
}

// The boot form as it is sent.
export type BootForm = {
  mac: string;
  kernel: string;
  sha: string;
  source: string;
  cmdline: string;
  tests: string[];
  scripts: string;
  scriptsGUI: boolean;
  timeout: string;
};

// The tests the lab offers, and which need the GUI session: labd's form names
// them but not that (ticket 174's BootTest has no such field).
export const guiTests = new Set(["gui-smoke", "gui-terminal"]);
const builtins = new Set(["gui-smoke", "gui-terminal", "suspend-devices"]);

const sha256 = /^[0-9a-f]{64}$/;

export type Spec = { ok: true; spec: JobSpec } | { ok: false; sentence: string };

// The job a filled form asks for, or what is wrong with the form, in labd's
// own page's words.
export function specOf(f: BootForm, holder: string): Spec {
  const no = (sentence: string): Spec => ({ ok: false, sentence });
  const spec: JobSpec = { device: f.mac, holder };
  if (f.cmdline) spec.cmdline = f.cmdline;
  if (!f.mac) return no("Choose a Mac.");
  switch (f.kernel) {
    case "artifact":
      if (!sha256.test(f.sha)) return no("A kernel artifact is named by its sha256, 64 characters: `lab upload FILE` prints it.");
      spec.kernel = f.sha;
      break;
    case "source":
      if (!f.source) return no("Paste the GitHub address of a repository, branch, commit or pull request.");
      spec.source = f.source;
      break;
    case "current":
      break;
    default:
      return no("Say which kernel to boot.");
  }
  const tests: NonNullable<JobSpec["tests"]> = [];
  for (const name of f.tests) {
    if (!builtins.has(name)) return no(`The lab has no test called "${name}".`);
    tests.push({ name, builtin: name, ...(guiTests.has(name) && { gui: true }) });
  }
  for (const line of f.scripts.split("\n")) {
    const words = line.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    if (words.length !== 2 || !sha256.test(words[1]))
      return no("Each of your own scripts is one line: its name and the sha256 of the uploaded script.");
    tests.push({ name: words[0], script: words[1], ...(f.scriptsGUI && { gui: true }) });
  }
  if (tests.length) spec.tests = tests;
  if (f.timeout) {
    const sec = Number(f.timeout);
    if (!/^\d+$/.test(f.timeout) || sec < 60 || sec > 1800) return no("The boot timeout is a number of seconds from 60 to 1800.");
    spec.boot_timeout_sec = sec;
  }
  return { ok: true, spec };
}

export const crashSpec = (mac: string, holder: string): JobSpec => ({ device: mac, holder, crash: "panic" });

export const jobWrite = (spec: JobSpec) => ({ route: "POST /api/jobs", target: "/api/jobs", body: spec });

// labd's answer to the job: queued, or its refusal (the Lease rule among them).
export async function submit(viewer: ViewerKind, spec: JobSpec, state: FixtureState = fixtureState()): Promise<Called<Job>> {
  const said = await answer(viewer, mTeamUp, () => null, state === "refusing" ? "" : state);
  if (!said.ok) return said;
  const write = jobWrite(spec);
  if (state === "refusing") return { ok: false, status: 403, sentence: write.body.crash ? refusals.crash : refusals.submit };
  return { ok: true, data: { id: "j1220-0930" } };
}

export const holderOf = (viewer: ViewerKind) => me(viewer).person?.handle ?? "";
