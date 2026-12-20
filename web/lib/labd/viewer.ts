// Who a request of the web's is for: a signed-out viewer, or a signed-in
// person in one of the web's sessions. labd decides what either may see or
// do; the web only says who is asking, with a Web pass for a person.

import type { PassHolder } from "./pass";

export type Viewer = { signedIn: false } | ({ signedIn: true } & PassHolder);

export const signedOut: Viewer = { signedIn: false };

// The viewer of the request being answered. Sign-in through the web (ticket
// 144) makes the sessions: this is where it reads the person's GitHub
// account id and their session, its id and when it began, from Better
// Auth's session. Until then nobody is signed in to the web.
export async function currentViewer(): Promise<Viewer> {
  return signedOut;
}

// The sign-in page, coming back to `back` (a path of the web's) afterwards.
export function signInPage(back?: string): string {
  return back ? `/sign-in?return=${encodeURIComponent(back)}` : "/sign-in";
}
