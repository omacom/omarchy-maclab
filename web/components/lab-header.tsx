import Link from "next/link";
import { headers } from "next/headers";
import { Button } from "@/components/ui/button";
import { pageHeader, signInOn } from "@/lib/auth/settings";
import { withBase } from "@/lib/base-path";
import { callLabd } from "@/lib/labd/client";
import { sessionStore } from "@/lib/labd/sessions";
import { currentViewer } from "@/lib/labd/viewer";

// Who is signed in, as labd knows them: their handle and their role. A
// session labd says has ended is deleted here, which signs the browser out.
async function signedIn(): Promise<{ handle?: string; role?: string } | undefined> {
  const viewer = await currentViewer();
  if (!viewer.signedIn) return undefined;
  const me = await callLabd(viewer, "GET /api/me", {}, await headers());
  if (me.ok) return me.data.person ? { handle: me.data.person.handle, role: me.data.role } : undefined;
  if (me.refusal.kind === "session ended") {
    await sessionStore().deleteSession(viewer.session);
    return undefined;
  }
  return {};
}

// The Lab address's top bar. The Docs address has its own
// (components/docs/docs-header.tsx).
// The sign-in page, coming back to the page the header is on.
async function signInLink() {
  const page = (await headers()).get(pageHeader) ?? "/";
  return page.startsWith("/sign-in") ? "/sign-in" : `/sign-in?return=${encodeURIComponent(page)}`;
}

export async function LabHeader() {
  const person = signInOn() ? await signedIn() : undefined;
  const signIn = signInOn() && !person ? await signInLink() : undefined;
  return (
    <header className="flex h-(--shell-height) items-center gap-4 border-b px-(--shell-gutter)">
      <Link href="/" className="shrink-0 text-panel font-medium tracking-heading">
        Omarchy Mac Lab
      </Link>
      {signInOn() && (
        <div className="ml-auto flex min-w-0 items-center gap-3 text-caption">
          {person ? (
            <>
              {person.handle && (
                <span className="min-w-0 truncate">
                  <span className="text-ink-body">@{person.handle}</span>
                  <span className="text-muted-foreground"> · {person.role}</span>
                </span>
              )}
              <form method="post" action={withBase("/auth/sign-out")} className="shrink-0">
                <Button type="submit" variant="ghost">
                  Sign out
                </Button>
              </form>
            </>
          ) : (
            <Link href={signIn ?? "/sign-in"} className="text-link hover:text-link-hover">
              Sign in
            </Link>
          )}
        </div>
      )}
    </header>
  );
}
