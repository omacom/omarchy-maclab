import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { contentSecurityPolicy } from "@/lib/csp";

// Every answer goes out under a policy with a nonce of its own. Next reads the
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
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}
