// A browser's session, as a request of the web's reads it.

import { getSessionCookie } from "better-auth/cookies";
import { signedOut, type Viewer } from "@/lib/labd/viewer";
import { auth } from "./auth";
import { cookiePrefix } from "./settings";

// Whether the request carries a session's cookie at all: one with none is
// asked nothing of the store.
export const carriesSession = (headers: Headers) => getSessionCookie(headers, { cookiePrefix: cookiePrefix() }) !== null;

// The viewer of a request: the person in the session its cookie names, with
// their GitHub account id read from the account GitHub signed them in with,
// never from a field a person can change; or a signed-out viewer. The
// session is only read here: its end moves on in refresh, where its cookie
// can be written too.
export async function viewerOf(headers: Headers): Promise<Viewer> {
  if (!carriesSession(headers)) return signedOut;
  let a;
  try {
    a = await auth();
  } catch (err) {
    console.error(`web: sign-in cannot start: ${(err as Error).message}`);
    return signedOut;
  }
  const s = await a.api.getSession({ headers, query: { disableRefresh: true } });
  if (!s) return signedOut;
  const ctx = await a.$context;
  const account = await ctx.adapter.findOne<{ accountId: string }>({
    model: "account",
    where: [
      { field: "userId", value: s.user.id },
      { field: "providerId", value: "github" },
    ],
  });
  const id = Number(account?.accountId);
  if (!Number.isSafeInteger(id) || id <= 0) return signedOut;
  return { signedIn: true, account: id, session: s.session.id, sessionBegan: new Date(s.session.createdAt) };
}

// A session used: its end moves on to 30 days from now, at most once a day,
// and the cookie with it. The cookies to set, if any.
export async function refresh(headers: Headers): Promise<string[]> {
  if (!carriesSession(headers)) return [];
  const { headers: set } = await (await auth()).api.getSession({ headers, returnHeaders: true });
  return set.getSetCookie();
}
