// The web's sign-in routes, under /auth: the only ones of Better Auth's that
// are open. Everything else of Better Auth's (changing the profile, linking
// accounts, listing sessions and the like) answers "not found".
//
//   POST /auth/sign-in/social   a form's post from the sign-in page, with the
//                               path to return to: on to GitHub
//   GET  /auth/callback/github  GitHub's way back: a session, or the sign-in
//                               page saying why not
//   POST /auth/sign-out         a form's post: labd is told the session
//                               ended, then it is deleted
//   GET  /auth/viewer           who is signed in, for the header after a
//                               move between pages
//
// Next strips the build's base path (/next for the preview) from the path a
// route handler sees; Better Auth's own base path holds it, so it is put
// back in front of what Better Auth is handed.

import { basePath } from "@/lib/base-path";
import { labURL } from "@/lib/lab-url";
import { signOut } from "@/lib/labd/sessions";
import { auth } from "./auth";
import { carriesSession } from "./session";
import { whoIsSignedIn } from "./who";
import { cookiePrefix, signInOn } from "./settings";

const plain = (status: number, sentence: string, more: Record<string, string> = {}) =>
  new Response(`${sentence}\n`, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store", ...more },
  });

const notFound = () => plain(404, "Not found.");

const notSetUp = "Sign-in is not set up on this lab yet.";

export const refusedReturn = "Refused: a sign-in returns only to a page of the Lab address.";

// The path of the Lab address a sign-in returns to, below the build's base
// path, from what a page asked: a path, and nothing that leaves it.
export function returnPath(asked: unknown): string | undefined {
  if (typeof asked !== "string" || asked === "") return "/";
  if (!asked.startsWith("/") || asked.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(asked)) return undefined;
  const lab = labURL();
  let url: URL;
  try {
    url = new URL(asked, lab);
  } catch {
    return undefined;
  }
  // A path can name another host once it is normalised: /x/..//evil.example.
  if (url.origin !== lab.origin || url.pathname.startsWith("//")) return undefined;
  return `${url.pathname}${url.search}`;
}

// Better Auth's answer to the request as it would have come with the base
// path still on it, with the body given.
async function toBetterAuth(request: Request, path: string, init: { method: string; body?: string; type?: string }) {
  const url = new URL(request.url);
  url.pathname = `${basePath}/auth${path}`;
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  if (init.type) headers.set("content-type", init.type);
  let a;
  try {
    a = await auth();
  } catch (err) {
    console.error(`web: sign-in cannot start: ${(err as Error).message}`);
    return plain(503, notSetUp);
  }
  return a.handler(new Request(url, { method: init.method, headers, body: init.body }));
}

// Where Better Auth's answer leads, as a redirect a browser follows, with
// the cookies it sets.
function onTo(location: string, from?: Response): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "private, no-store" });
  for (const cookie of from?.headers.getSetCookie() ?? []) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

const page = (path: string) => `${labURL().origin}${basePath}${path}`;

async function signInWithGitHub(request: Request): Promise<Response> {
  const form = await request.formData().catch(() => undefined);
  const back = returnPath(form?.get("return") ?? "");
  if (!back) return plain(400, refusedReturn);
  const answer = await toBetterAuth(request, "/sign-in/social", {
    method: "POST",
    type: "application/json",
    body: JSON.stringify({
      provider: "github",
      callbackURL: page(back),
      errorCallbackURL: page(`/sign-in?return=${encodeURIComponent(back)}`),
    }),
  });
  if (answer.status === 503) return answer;
  if (answer.status === 429) return plain(429, "Too many sign-ins from this address: try again in a minute.", { "Retry-After": answer.headers.get("x-retry-after") ?? "60" });
  const said = answer.ok ? ((await answer.json().catch(() => undefined)) as { url?: unknown } | undefined) : undefined;
  if (typeof said?.url !== "string") return onTo(page(`/sign-in?return=${encodeURIComponent(back)}&error=unavailable`));
  return onTo(said.url, answer);
}

// The browser's session cookie, cleared: for a sign-out that could not reach
// the store, so that the browser holds no session that would work again.
function clearedCookie() {
  const secure = labURL().protocol === "https:";
  const name = `${secure ? "__Secure-" : ""}${cookiePrefix()}.session_token`;
  return `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

async function signOutHere(request: Request): Promise<Response> {
  const failed = () => plain(
    503,
    "Sign-out did not reach the sign-in store or could not finish. This browser’s cookie is cleared, but the session may still be active. Sign in again and choose Sign out everywhere.",
    { "Set-Cookie": clearedCookie() },
  );
  try {
    // An unavailable store cannot count as a signed-out viewer. Ending a
    // session needs only its id, even if the account has since gone.
    const headers = request.headers;
    const current = carriesSession(headers)
      ? await (await auth()).api.getSession({ headers, query: { disableRefresh: true } })
      : null;
    const ended = current ? await signOut(current.session.id) : undefined;
    const answer = await toBetterAuth(request, "/sign-out", { method: "POST", type: "application/json", body: "{}" });
    if (!answer.ok) return failed();
    if (ended && !ended.ok) {
      const warning = plain(503, "Sign-out is incomplete. This browser’s session ended, but we could not reach the lab to confirm it. The web will try again.");
      for (const cookie of answer.headers.getSetCookie()) warning.headers.append("Set-Cookie", cookie);
      return warning;
    }
    return onTo(page("/"), answer);
  } catch {
    return failed();
  }
}

export async function handle(request: Request, path: string): Promise<Response> {
  if (!signInOn()) return notFound();
  switch (`${request.method} ${path}`) {
    case "POST /sign-in/social":
      return signInWithGitHub(request);
    case "GET /callback/github":
      return toBetterAuth(request, path, { method: "GET" });
    case "POST /sign-out":
      return signOutHere(request);
    case "GET /viewer":
      return Response.json(
        { person: await whoIsSignedIn(request.headers) },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    default:
      return notFound();
  }
}
