import { headers } from "next/headers";
import type { NextRequest } from "next/server";
import { relay } from "@/lib/labd/relay";
import { currentViewer } from "@/lib/labd/viewer";

// The read relay (lib/labd/relay.ts) answers GET alone. Next answers 405 to
// a method a route has no handler for, but would answer HEAD and OPTIONS
// itself: those are refused here too.
export async function GET(request: NextRequest) {
  return relay(await currentViewer(), request.nextUrl.pathname, request.nextUrl.search, await headers(), request.signal);
}

const onlyGET = () => new Response(null, { status: 405, headers: { Allow: "GET", "Cache-Control": "private, no-store" } });

export const HEAD = onlyGET;
export const OPTIONS = onlyGET;
