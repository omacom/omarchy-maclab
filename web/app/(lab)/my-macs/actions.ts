"use server";

import type { MacOSLine, MyMacAct } from "@/components/my-macs/types";
import { fixturesOn, readFixture } from "@/lib/fixtures";
import { type FormAnswer, type FormRefused, notReached } from "@/lib/forms";

import { connected, post } from "@/lib/people/labd";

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
  if (connected()) {
    const params = { name: mac };
    switch (a.act) {
      case "pause":
        return post("/my-macs", "POST /api/my-macs/{name}/pause", { params, body: a.body });
      case "resume":
        return post("/my-macs", "POST /api/my-macs/{name}/resume", { params });
      case "limit":
        return post("/my-macs", "POST /api/my-macs/{name}/limit", { params, body: a.body });
      case "remove-limit":
        return post("/my-macs", "POST /api/my-macs/{name}/remove-limit", { params });
      case "window":
        return post("/my-macs", "POST /api/my-macs/{name}/window", { params, body: a.body });
      case "leave":
        return post("/my-macs", "POST /api/my-macs/{name}/leave", { params, body: a.body });
      case "delete-report":
        return post("/my-macs", "POST /api/my-macs/{name}/reports/{id}/delete", {
          params: { ...params, id: a.report },
          body: a.body,
        });
      case "at-mac": {
        const result = await post("/my-macs", "POST /api/devices/{name}/macos/at-mac", { params });
        return "refused" in result ? result : { done: true };
      }
    }
  }
  if (!reMac.test(mac) || !acts.has(a.act) || (a.act === "delete-report" && !reId.test(a.report)))
    return { refused: "The lab has no such Mac of yours." };
  const confirm = "body" in a && "confirm" in a.body && a.body.confirm === true;
  return answer(a.act, mac, confirm);
}

export async function setUpMacOS(mac: string): Promise<MacOSLine | FormRefused> {
  if (connected()) return post("/my-macs", "POST /api/my-macs/{name}/macos", { params: { name: mac } });
  if (!reMac.test(mac)) return { refused: "The lab has no such Mac of yours." };
  const answers = fixturesOn() ? await readFixture<Answers>("my-macs", "answers") : undefined;
  const line = answers?.macos;
  return line?.line ? { line: line.line, expires: line.expires } : { refused: notReached };
}

export async function pressDone(compare: string): Promise<FormAnswer> {
  if (connected()) {
    const result = await post("/my-macs", "POST /api/compares/{id}/done", { params: { id: compare } });
    return "refused" in result ? result : { done: true };
  }
  if (!reId.test(compare)) return { refused: "No such Compare waits for a person." };
  return answer("done", compare, true);
}

export async function acceptTerms(sha256: string): Promise<FormAnswer> {
  if (connected()) return post("/my-macs", "POST /api/my-macs/accept-terms", { body: { accept_terms: sha256 } });
  return answer("accept-terms", "", true);
}
