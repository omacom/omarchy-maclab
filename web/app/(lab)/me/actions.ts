"use server";

import type { TokenMade } from "@/components/me/types";
import { fixturesOn, readFixture } from "@/lib/fixtures";
import { type FormAnswer, type FormRefused, notReached } from "@/lib/forms";

// The forms of My account. labd takes them as the forms of its own page
// under /api/me/ once ticket 137 adds them; ending one browser session is
// the web's (ticket 144), which tells labd the session's id first. Until
// then they are answered from web/test/fixtures/me/answers.json where
// fixtures are on, and refused anywhere else.

type Answers = Record<string, Record<string, string>>;

const answers = async () => (fixturesOn() ? await readFixture<Answers>("me", "answers") : undefined);

async function twice(act: string, confirm: boolean, name = ""): Promise<FormAnswer> {
  const all = await answers();
  if (!all) return { refused: notReached };
  const sentence = all[act]?.confirm;
  return sentence && !confirm ? { confirm: sentence.replaceAll("{name}", name) } : { done: true };
}

const reName = /^[^"\n\r]{1,64}$/;
const periods = new Set(["30", "90", "365", "never"]);
const whole = (n: number) => Number.isSafeInteger(n) && n > 0;

export async function makeToken(name: string, period: string): Promise<TokenMade | FormRefused> {
  if (!reName.test(name)) return { refused: "A Lab token's name is one line of up to 64 characters, without a double quote." };
  if (!periods.has(period)) return { refused: "A Lab token lasts 30 days, 90 days or 1 year unused, or never expires." };
  const made = (await answers())?.["make-token"];
  return made ? { name, secret: made.secret, expires: made.expires } : { refused: notReached };
}

export async function renewToken(id: number): Promise<FormAnswer> {
  return whole(id) ? twice("renew-token", true) : { refused: "You have no such Lab token." };
}

export async function revokeToken(id: number, confirm: boolean): Promise<FormAnswer> {
  return whole(id) ? twice("revoke-token", confirm, `token ${id}`) : { refused: "You have no such Lab token." };
}

export async function signMacOut(id: number, confirm: boolean): Promise<FormAnswer> {
  return whole(id) ? twice("sign-mac-out", confirm) : { refused: "No such Mac is signed in as you." };
}

export async function endSession(id: string, confirm: boolean): Promise<FormAnswer> {
  return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? twice("end-session", confirm) : { refused: "You have no such session." };
}

export async function signOutEverywhere(confirm: boolean): Promise<FormAnswer> {
  return twice("sign-out-everywhere", confirm);
}

export async function endAllAccess(confirm: boolean): Promise<FormAnswer> {
  return twice("end-all-access", confirm);
}

export async function forget(confirm: boolean): Promise<FormAnswer> {
  return twice("forget", confirm);
}

export async function acceptTerms(): Promise<FormAnswer> {
  return twice("accept-terms", true);
}
