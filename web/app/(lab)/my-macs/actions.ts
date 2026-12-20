"use server";

import type { MacOSLine, MyMacAct } from "@/components/my-macs/types";
import { fixturesOn, readFixture } from "@/lib/fixtures";
import { type FormAnswer, type FormRefused, notReached } from "@/lib/forms";

// The forms of My Macs. Each is the card's form under /api/my-macs/{name}/
// (api/openapi.yaml), or Done (POST /api/compares/{id}/done), the at-the-Mac
// run (POST /api/devices/{name}/macos/at-mac) and Accept of changed terms.
// Until the web's client (ticket 143) sends them to labd, they are answered
// from web/test/fixtures/my-macs/answers.json where fixtures are on, and
// refused anywhere else.

const reMac = /^[a-z0-9][a-z0-9-]{0,30}$/;
const reId = /^[A-Za-z0-9-]{1,64}$/;
const acts = new Set(["pause", "resume", "limit", "remove-limit", "window", "leave", "delete-report", "at-mac"]);

type Answers = Record<string, Record<string, string>>;

async function answer(act: string, mac: string, confirm: boolean): Promise<FormAnswer> {
  const answers = fixturesOn() ? await readFixture<Answers>("my-macs", "answers") : undefined;
  if (!answers) return { refused: notReached };
  const sentence = answers[act]?.confirm;
  return sentence && !confirm ? { confirm: sentence.replaceAll("{name}", mac) } : { done: true };
}

export async function myMacAct(mac: string, a: MyMacAct): Promise<FormAnswer> {
  if (!reMac.test(mac) || !acts.has(a.act) || (a.act === "delete-report" && !reId.test(a.report)))
    return { refused: "The lab has no such Mac of yours." };
  const confirm = "body" in a && "confirm" in a.body && a.body.confirm === true;
  return answer(a.act, mac, confirm);
}

export async function setUpMacOS(mac: string): Promise<MacOSLine | FormRefused> {
  if (!reMac.test(mac)) return { refused: "The lab has no such Mac of yours." };
  const answers = fixturesOn() ? await readFixture<Answers>("my-macs", "answers") : undefined;
  const line = answers?.macos;
  return line?.line ? { line: line.line, expires: line.expires } : { refused: notReached };
}

export async function pressDone(compare: string): Promise<FormAnswer> {
  if (!reId.test(compare)) return { refused: "No such Compare waits for a person." };
  return answer("done", compare, true);
}

export async function acceptTerms(): Promise<FormAnswer> {
  return answer("accept-terms", "", true);
}
