import { type NextRequest, NextResponse } from "next/server";
import { signInOn } from "@/lib/auth/settings";
import { viewerOf } from "@/lib/auth/session";
import { onDocsAddress } from "@/lib/docs/address";
import { labURL } from "@/lib/lab-url";
import { missingRecord } from "@/lib/labd/ahead";
import { callLabd } from "@/lib/labd/client";
import { sessionStore } from "@/lib/labd/sessions";
import { signedOut } from "@/lib/labd/viewer";
import { shellHeader, summary } from "./summary";
import { offers, pageOf, hasFleet } from "./navigation";

const refuse = (sentence = "Sign in to continue.") =>
  new NextResponse(sentence + "\n", { status: 403, headers: { "Cache-Control": "private, no-store" } });

type Decision = NextResponse | "missing" | undefined;

// Before the relay, route handlers, server actions or a page's first byte.
// My Macs also opens Fleet's own cards.
export async function gate(request: NextRequest, headers: Headers): Promise<Decision> {
  const { pathname: path, search } = request.nextUrl;
  const read = request.method === "GET" || request.method === "HEAD";
  if (read && path.startsWith("/_next/static/")) return;
  if (onDocsAddress(request.headers.get("host"))) return;
  if (read && (path === "/sign-in" || path === "/auth/callback/github")) return;
  if (
    request.method === "POST" &&
    !request.headers.has("next-action") &&
    (path === "/auth/sign-in/social" || path === "/auth/sign-out")
  )
    return;

  const mac = /^\/macs\/([^/]+)$/.exec(path);
  const job = /^\/jobs\/([^/]+)$/.exec(path);
  const page = pageOf(path);
  if (!signInOn() || (!mac && !page)) return;
  const from = request.headers;
  let viewer = signInOn() ? await viewerOf(from) : signedOut;
  const signIn = () => {
    if (
      !read ||
      path === "/live" ||
      path.startsWith("/relay/") ||
      path.startsWith("/auth/")
    )
      return refuse();
    const url = new URL("/sign-in", labURL());
    url.searchParams.set("return", path + search);
    return NextResponse.redirect(url, { headers: { "Cache-Control": "private, no-store" } });
  };
  let me = await callLabd(viewer, "GET /api/me", {}, from);
  if (!me.ok) {
    const reason = me.refusal;
    if (viewer.signedIn && (reason.kind === "blocked" || reason.kind === "session ended")) {
      await sessionStore().deleteSession(viewer.session);
      viewer = signedOut;
      me = await callLabd(viewer, "GET /api/me", {}, from);
    }
    if (!me.ok) return;
  }
  if (read) headers.set(shellHeader, Buffer.from(JSON.stringify(summary(me.data))).toString("base64url"));
  if (read && page === "/my-macs" && hasFleet(me.data)) {
    const mine = /^\/my-macs(?:\/([a-z0-9][a-z0-9-]{0,30}))?$/.exec(path);
    if (!mine) return "missing";
    const url = new URL("/fleet", labURL());
    url.search = search;
    url.searchParams.set("show", "mine");
    if (mine[1]) url.hash = `mac-${mine[1]}`;
    return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "private, no-store" } });
  }
  // The Jobs list and Fleet have narrower reach than an individual job or Mac.
  if (mac) {
    if (me.data.macs?.some((m) => encodeURIComponent(m.name) === mac[1])) return;
  } else if (job) {
    if (!viewer.signedIn) return signIn();
    const answer = await callLabd(viewer, "GET /api/jobs/{id}", { params: { id: job[1] } }, from);
    if (!answer.ok && answer.refusal.kind === "session ended") {
      await sessionStore().deleteSession(viewer.session);
      return signIn();
    }
    return missingRecord(answer) ? "missing" : undefined;
  } else if (!page || offers(me.data, page) || (path === "/fleet" && offers(me.data, "/my-macs"))) return;
  return viewer.signedIn ? "missing" : signIn();
}
