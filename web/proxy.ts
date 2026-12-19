import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { contentSecurityPolicy } from "@/lib/csp";

// Next makes one document ahead of any request: its own page for a failure of
// the server, which it also serves at this path. Made when the app is built,
// it carries no nonce, so nobody is given it for the asking: the path answers
// as any path with no page does.
const builtAhead = "/_global-error";

// Every page goes out under a policy with a nonce of its own. Next reads the
// nonce from the policy on the request and puts it on each script it writes
// into the page, which is why a page is rendered when it is asked for.
//
// There is no matcher: one written as a pattern over every path, /(.*), misses
// the page at the base path itself.
export function proxy(request: NextRequest) {
  const policy = contentSecurityPolicy(randomBytes(16).toString("base64"), {
    development: process.env.NODE_ENV === "development",
  });

  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response =
    request.nextUrl.pathname === builtAhead
      ? NextResponse.rewrite(noPage(request), { request: { headers } })
      : NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

function noPage(request: NextRequest) {
  const url = request.nextUrl.clone();
  url.pathname = "/_not-found";
  return url;
}
