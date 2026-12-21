import { NextResponse } from "next/server";
import { connected } from "@/lib/people/labd";
import { fixturesOn } from "@/lib/fixtures";

// The link of a Notice, /my-macs/<name>: it leads to the Mac's card, or to
// its line among the Macs that left. It says nothing of whether a Mac of
// that name is there. As My Macs itself, it is not found until the page has
// labd's answer to show.
export async function GET(request: Request, { params }: RouteContext<"/my-macs/[name]">) {
  const { name } = await params;
  if ((!fixturesOn() && !connected()) || !/^[a-z0-9][a-z0-9-]{0,30}$/.test(name)) return new NextResponse(null, { status: 404 });
  const to = new URL(request.url);
  to.pathname = to.pathname.replace(/\/[^/]*$/, "");
  to.search = "";
  to.hash = `mac-${name}`;
  return NextResponse.redirect(to, { status: 303, headers: { "Cache-Control": "private, no-store" } });
}
