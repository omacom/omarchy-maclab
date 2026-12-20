import { randomUUID } from "node:crypto";
import Link from "next/link";
import { headers } from "next/headers";
import { HeaderPerson } from "@/components/sign-in/header-person";
import { signInOn } from "@/lib/auth/settings";
import { whoIsSignedIn } from "@/lib/auth/who";

// The Lab address's top bar. The Docs address has its own
// (components/docs/docs-header.tsx).
export async function LabHeader() {
  const person = signInOn() ? await whoIsSignedIn(await headers()) : null;
  return (
    <header className="flex h-(--shell-height) items-center gap-4 border-b px-(--shell-gutter)">
      <Link href="/" className="shrink-0 text-panel font-medium tracking-heading">
        Omarchy Mac Lab
      </Link>
      {signInOn() && (
        <div className="ml-auto flex min-w-0 items-center gap-3 text-caption">
          {/* A key of each rendering's own: a refresh of the page starts it
              again from what the server found. */}
          <HeaderPerson key={randomUUID()} first={person} />
        </div>
      )}
    </header>
  );
}
