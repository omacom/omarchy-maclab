import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { contentSecurityPolicy } from "@/lib/csp";
import { docsPath, onDocsAddress } from "@/lib/docs/address";
import { relayPrefix } from "@/lib/labd/relay-prefix";
import { notFoundAhead, notFoundOf } from "@/lib/not-found";
import { originAllows, refusedWrite } from "@/lib/origin";

// Next makes one document ahead of any request: its own page for a failure of
// the server, which it also serves at this path. Made when the app is built,
// it carries no nonce, so nobody is given it for the asking: the path answers
// as any path with no page does.
const builtAhead = "/_global-error";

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
export async function proxy(request: NextRequest) {
  if (!originAllows(request.method, request.headers)) {
    return new NextResponse(`${refusedWrite}\n`, {
      status: 403,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  }
  // The relay's answers carry a policy of their own (lib/labd/relay.ts). The
  // Docs address has no relay.
  const { pathname } = request.nextUrl;
  const relayed = pathname.startsWith(`${relayPrefix}/`);
  if (relayed && !onDocsAddress(request.headers.get("host"))) return NextResponse.next();

  const policy = contentSecurityPolicy(randomBytes(16).toString("base64"), {
    development: process.env.NODE_ENV === "development",
  });

  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  headers.delete(notFoundOf);
  // The Docs address shows the docs pages at its root, and nothing else.
  const docs = onDocsAddress(request.headers.get("host")) ? docsPath(request.nextUrl.pathname) : undefined;
  // A page known to be not found is answered by the not-found page from the
  // start (lib/not-found.ts).
  const { pathname, searchParams } = request.nextUrl;
  const missing = pathname === builtAhead ? (docs ? "docs" : "lab") : await notFoundAhead(docs ?? pathname, searchParams);
  if (missing) headers.set(notFoundOf, missing);
  const response = missing
    ? NextResponse.rewrite(noPage(request), { request: { headers } })
    : docs
      ? NextResponse.rewrite(to(request, docs), { request: { headers } })
      : NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

function noPage(request: NextRequest) {
  return to(request, "/_not-found");
}

function to(request: NextRequest, pathname: string) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  return url;
}
