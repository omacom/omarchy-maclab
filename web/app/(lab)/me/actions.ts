"use server";

import type { TokenMade } from "@/components/me/types";
import { fixturesOn, readFixture } from "@/lib/fixtures";
import { type FormAnswer, type FormRefused, notReached } from "@/lib/forms";

import { connected, post, read } from "@/lib/people/labd";
import { browsers } from "@/lib/people/browsers";
import { currentViewer } from "@/lib/labd/viewer";
import { sessionStore } from "@/lib/labd/sessions";
import { callLabd, webItself } from "@/lib/labd/client";
import { sentenceOf } from "@/lib/labd/answer";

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
  if (connected()) return post("/me", "POST /api/me/tokens", { body: { name, period } });
  if (!reName.test(name))
    return { refused: "A Lab token's name is one line of up to 64 characters, without a double quote." };
  if (!periods.has(period))
    return { refused: "A Lab token lasts 30 days, 90 days or 1 year unused, or never expires." };
  const made = (await answers())?.["make-token"];
  return made ? { name, secret: made.secret, expires: made.expires } : { refused: notReached };
}

export async function renewToken(id: number): Promise<FormAnswer> {
  if (connected()) return post("/me", "POST /api/me/tokens/{token}/renew", { params: { token: String(id) } });
  return whole(id) ? twice("renew-token", true) : { refused: "You have no such Lab token." };
}

export async function revokeToken(id: number, confirm: boolean): Promise<FormAnswer> {
  if (connected())
    return post("/me", "POST /api/me/tokens/{token}/revoke", { params: { token: String(id) }, body: { confirm } });
  return whole(id) ? twice("revoke-token", confirm, `token ${id}`) : { refused: "You have no such Lab token." };
}

export async function signMacOut(id: number, confirm: boolean): Promise<FormAnswer> {
  if (connected())
    return post("/me", "POST /api/me/macs/{signin}/sign-out", { params: { signin: String(id) }, body: { confirm } });
  return whole(id) ? twice("sign-mac-out", confirm) : { refused: "No such Mac is signed in as you." };
}

export async function endSession(id: string, confirm: boolean): Promise<FormAnswer> {
  if (connected()) {
    // The web's own pass may end any session. Recheck ownership on both presses.
    const self = await read("/me", "GET /api/me/account", {});
    if ("failed" in self) return { refused: self.failed };
    const own = (await browsers(await currentViewer())).find((s) => s.id === id);
    if (!own) return { refused: "You have no such session." };
    if (!confirm) return { confirm: own.here ? "Sign out of this browser" : "Sign out of that browser" };
    const result = await callLabd(webItself, "POST /api/web/sessions/ended", { body: { session: own.id } });
    if (!result.ok) return { refused: sentenceOf(result.refusal) };
    await sessionStore().deleteSession(own.id);
    return { done: true };
  }
  return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? twice("end-session", confirm) : { refused: "You have no such session." };
}

export async function signOutEverywhere(confirm: boolean): Promise<FormAnswer> {
  if (connected()) return post("/me", "POST /api/me/sign-out-everywhere", { body: { confirm } });
  return twice("sign-out-everywhere", confirm);
}

export async function endAllAccess(confirm: boolean): Promise<FormAnswer> {
  if (connected()) return post("/me", "POST /api/me/end-all-access", { body: { confirm } });
  return twice("end-all-access", confirm);
}

export async function forget(confirm: boolean): Promise<FormAnswer> {
  if (connected()) return post("/me", "POST /api/me/forget", { body: { confirm } });
  return twice("forget", confirm);
}

export async function acceptTerms(sha256: string): Promise<FormAnswer> {
  if (connected()) return post("/me", "POST /api/my-macs/accept-terms", { body: { accept_terms: sha256 } });
  return twice("accept-terms", true);
}
