import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { github, signInOn } from "@/lib/auth/settings";
import { contentSecurityPolicy } from "@/lib/csp";
import { docsPath, onDocsAddress } from "@/lib/docs/address";
import { relayPrefix } from "@/lib/labd/relay-prefix";
import { notFoundAhead, notFoundOf } from "@/lib/not-found";
import { shellHeader } from "@/lib/shell/summary";
import { gate } from "@/lib/shell/gate";
import { originAllows, refusedWrite } from "@/lib/origin";

// Next makes one document ahead of any request: its own page for a failure of
// the server, which it also serves at this path. Made when the app is built,
// it carries no nonce, so nobody is given it for the asking: the path answers
// as any path with no page does.
const builtAhead = "/_global-error";

// GitHub's origin, where a sign-in goes; none for a stand-in named wrongly.
function gitHubWeb() {
  try {
    return github().web;
  } catch {
    return "";
  }
}

// Every page goes out under a policy with a nonce of its own. Next reads the
// nonce from the policy on the request and puts it on each script it writes
// into the page, which is why a page is rendered when it is asked for.
//
// Before anything, a write that does not come from a page of the Lab address
// is refused (lib/origin.ts): a server action, a form's post or any route's.
//
// There is no matcher: one written as a pattern over every path, /(.*), misses
// the page at the base path itself, and a path it missed would skip the
// origin's check.
//
// A request with a session's cookie moves the session's end on (lib/auth/
// session.ts), at most once a day, with the cookie's: only here can a page's
// answer set a cookie.
export async function proxy(request: NextRequest) {
  if (!originAllows(request.method, request.headers)) {
    return new NextResponse(`${refusedWrite}\n`, {
      status: 403,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  }
  const headers = new Headers(request.headers);
  headers.delete(shellHeader);
  const access = await gate(request, headers);
  if (access instanceof NextResponse) return access;
  // The relay's answers carry a policy of their own (lib/labd/relay.ts). The
  // Docs address has no relay.
  const { pathname } = request.nextUrl;
  const relayed = pathname.startsWith(`${relayPrefix}/`);
  if (relayed && !onDocsAddress(request.headers.get("host"))) {
    headers.delete(shellHeader);
    return NextResponse.next({ request: { headers } });
  }

  const policy = contentSecurityPolicy(randomBytes(16).toString("base64"), {
    development: process.env.NODE_ENV === "development",
    signIn: signInOn() && !onDocsAddress(request.headers.get("host")) ? gitHubWeb() : "",
  });

  headers.set("Content-Security-Policy", policy);
  headers.delete(notFoundOf);
  // The Docs address shows the docs pages at its root, and nothing else.
  const docs = onDocsAddress(request.headers.get("host")) ? docsPath(request.nextUrl.pathname) : undefined;
  if (!docs && /^(?:GET|HEAD)$/.test(request.method)) {
    // Keep old addresses reversible until the switch settles and the old site can retire.
    const temporary = (url: NextRequest["nextUrl"]) =>
      NextResponse.redirect(url, { status: 307, headers: { "Cache-Control": "private, no-store" } });
    if (pathname === "/auth/github/callback") {
      // A callback for labd's retired flow cannot finish a new sign-in.
      const fresh = to(request, "/sign-in");
      fresh.search = "";
      return temporary(fresh);
    }
    const target = oldPage(pathname);
    if (target) return temporary(to(request, target));
  }
  // A page known to be not found is answered by the not-found page from the
  // start (lib/not-found.ts).
  const { searchParams } = request.nextUrl;
  const missing = access === "missing" || pathname === builtAhead ? (docs ? "docs" : "lab") : await notFoundAhead(docs ?? pathname, searchParams, headers);
  if (missing) headers.set(notFoundOf, missing);
  const response = missing
    ? NextResponse.rewrite(noPage(request), { request: { headers } })
    : docs
      ? NextResponse.rewrite(to(request, docs), { request: { headers } })
      : NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  if (refreshes(request)) {
    const { refresh } = await import("@/lib/auth/session");
    try {
      for (const cookie of await refresh(request.headers)) response.headers.append("Set-Cookie", cookie);
    } catch (err) {
      console.error(`web: a session not moved on: ${(err as Error).message}`);
    }
  }
  return response;
}

// A page's request on the Lab address, in a process that signs people in.
// Sign-in's own routes set their cookies themselves.
function refreshes(request: NextRequest) {
  const { pathname } = request.nextUrl;
  return (
    signInOn() &&
    !onDocsAddress(request.headers.get("host")) &&
    !pathname.startsWith("/_next/") &&
    !pathname.startsWith("/auth/")
  );
}

function noPage(request: NextRequest) {
  return to(request, "/_not-found");
}

function to(request: NextRequest, pathname: string) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  return url;
}

// Keep the query, the destination's own access check.
// Match only page shapes, never a deletion link or an old form submission.
function oldPage(path: string) {
  if (path === "/macs") return "/fleet";
  if (path === "/benchmarks") return "/performance";
  if (/^\/reports\/[^/]+$/.test(path)) return "/results" + path;
  if (/^\/results\/models(?:\/[^/]+)?$/.test(path)) return path.slice("/results".length);
  if (path === "/matrix") return "/results";
  if (/^\/r\/[^/]+$/.test(path)) return "/results/reports/" + path.slice(3);
  if (/^\/(?:aurora|data|gaps|reports|(?:features|compares)(?:\/[^/]+)?)$/.test(path)) return "/results" + path;
}
