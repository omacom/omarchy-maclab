// Who a request of the web's is for: a signed-out viewer, or a signed-in
// person in one of the web's sessions. labd decides what either may see or
// do; the web only says who is asking, with a Web pass for a person.

import { headers } from "next/headers";
import { signInOn } from "@/lib/auth/settings";
import type { PassHolder } from "./pass";

export type Viewer = { signedIn: false } | ({ signedIn: true } & PassHolder);

export const signedOut: Viewer = { signedIn: false };

// The viewer of the request being answered: the person in its Better Auth
// session (lib/auth/session.ts), with their GitHub account id and their
// session, its id and when it began. In a process with sign-in off nobody
// is signed in.
export async function currentViewer(): Promise<Viewer> {
  if (!signInOn()) return signedOut;
  const { viewerOf } = await import("@/lib/auth/session");
  return viewerOf(await headers());
}

// The sign-in page, coming back to `back` (a path of the web's) afterwards.
export function signInPage(back?: string): string {
  return back ? `/sign-in?return=${encodeURIComponent(back)}` : "/sign-in";
}
