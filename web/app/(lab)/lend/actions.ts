"use server";

import type { CodeAnswer, LendApproval, LendDone } from "@/components/lend/types";
import { fixturesOn, readFixture } from "@/lib/fixtures";
import { type FormAnswer, type FormRefused, notReached } from "@/lib/forms";

import { connected, post } from "@/lib/people/labd";

type Answers = {
  withdraw: { confirm: string };
  codes: Record<string, CodeAnswer>;
  "wrong-code": string;
  approved: string;
  cancelled: string;
};

const answers = async () => (fixturesOn() ? await readFixture<Answers>("lend", "answers") : undefined);
const reCode = /^[A-Za-z0-9-]{1,12}$/;
const reMac = /^[a-z0-9][a-z0-9-]{0,30}$/;
const reSHA = /^[0-9a-f]{64}$/;

export async function requestToLend(model: string, note: string, contact: string): Promise<FormAnswer> {
  if (connected()) return post("/lend", "POST /api/lend/request", { body: { model, note, contact } });
  if (!/^[A-Za-z0-9-]{1,32}$/.test(model)) return { refused: "Choose the Mac's model." };
  if (note.length > 500 || contact.length > 200)
    return { refused: "A note is up to 500 characters, a contact up to 200." };
  return (await answers()) ? { done: true } : { refused: notReached };
}

export async function withdraw(confirm: boolean): Promise<FormAnswer> {
  if (connected()) return post("/lend", "POST /api/lend/request/withdraw", { body: { confirm } });
  const all = await answers();
  if (!all) return { refused: notReached };
  return confirm ? { done: true } : all.withdraw;
}

export async function checkCode(code: string): Promise<CodeAnswer> {
  if (connected()) return post("/lend/confirm", "POST /api/lend/confirm", { body: { code } });
  const all = await answers();
  if (!all) return { refused: notReached };
  const key = code.trim().toUpperCase();
  return (reCode.test(key) && all.codes[key]) || { refused: all["wrong-code"] };
}

export async function approve(body: LendApproval): Promise<LendDone | FormRefused> {
  if (connected()) return post("/lend/confirm", "POST /api/lend/confirm/approve", { body });
  const all = await answers();
  if (!all) return { refused: notReached };
  if (!reMac.test(body.name ?? ""))
    return { refused: "A Mac's name is lowercase letters, digits and dashes, up to 31." };
  if (!reSHA.test(body.accept_terms)) return { refused: "Accept the terms to lend this Mac." };
  if (!("lend" in (all.codes[body.code] ?? {}))) return { refused: all["wrong-code"] };
  return { done: all.approved.replaceAll("{name}", body.name ?? ""), my_macs: true };
}

export async function cancel(code: string): Promise<LendDone | FormRefused> {
  if (connected()) return post("/lend/confirm", "POST /api/lend/confirm/cancel", { body: { code } });
  const all = await answers();
  if (!all) return { refused: notReached };
  return reCode.test(code) ? { done: all.cancelled, my_macs: false } : { refused: all["wrong-code"] };
}
