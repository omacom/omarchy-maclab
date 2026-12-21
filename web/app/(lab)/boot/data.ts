import { headers } from "next/headers";
import { fixturesOn, forPage as playedPage } from "@/lib/fixture-labd";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import {
  answer,
  type Called,
  type FixtureState,
  fixture,
  fixtureState,
  fixtureViewer,
  held,
  type ViewerKind,
} from "@/lib/fixture-labd";
import type { BootData, Job, JobSpec, MeAnswer } from "@/lib/shapes";

// Who labd answers the form and a job (x-lab-viewers).
export const mTeamUp: readonly ViewerKind[] = ["m-team", "maintainer", "admin"];

export async function load({
  viewer = fixtureViewer(),
  mac = "",
  sha = "",
  state = fixtureState(),
}: { viewer?: ViewerKind; mac?: string; sha?: string; state?: FixtureState } = {}): Promise<Called<BootData>> {
  return answer(
    viewer,
    mTeamUp,
    async () => {
      const data = await held<BootData>("boot", state === "empty" ? `boot.${viewer}.none` : `boot.${viewer}`);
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

const sha256 = /^[0-9a-f]{64}$/;

export type Spec = { ok: true; spec: JobSpec } | { ok: false; sentence: string };

// The job a filled form asks for, or what is wrong with the form, in labd's
// own page's words.
export function specOf(f: BootForm, holder: string, offered: BootData["Offered"] = null): Spec {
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
    const test = offered?.find((t) => t.Name === name);
    if (!test) return no(`The lab has no test called "${name}".`);
    tests.push({ name, builtin: name, ...(test.GUI && { gui: true }) });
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
  if (state === "refusing") return { ok: false, status: 403, sentence: (await held<Record<string, string>>("boot", "refusals"))[write.body.crash ? "crash" : "submit"] };
  return { ok: true, data: { id: "j1220-0930" } };
}

export const holderOf = async (viewer: ViewerKind) => (await fixture<MeAnswer>("viewer", viewer))?.person?.handle ?? "";

export async function readPage(back: string, mac: string, sha: string) {
  if (fixturesOn()) {
    const viewer = fixtureViewer();
    return playedPage(await load({ viewer, mac, sha }), viewer, back);
  }
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "GET /api/boot", { query: { mac } }, await headers());
  if (called.ok) called.data.SHA = sha;
  return forPage(called, viewer, back);
}
