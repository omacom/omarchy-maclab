import { existsSync } from "node:fs";
import { signInOn } from "@/lib/auth/settings";
import { labdSocket, type Called } from "./client";
import { signedOut } from "./viewer";

// A configured lab that stops answering is an error. Only a standalone
// build without sign-in or a socket hides the pages altogether.
export const hasLabd = () => signInOn() || !!process.env.LAB_WEB_LABD_SOCKET || existsSync(labdSocket());

export async function viewerAhead(from: Headers) {
  return signInOn() ? (await import("@/lib/auth/session")).viewerOf(from) : signedOut;
}

// Decide before streaming. Leave sign-in, expired sessions and failures to the page.
export function missingRecord(answer: Called<unknown>) {
  return !answer.ok && answer.refusal.kind === "refused" && !answer.refusal.passRefused &&
    (answer.refusal.status === 403 || answer.refusal.status === 404);
}
