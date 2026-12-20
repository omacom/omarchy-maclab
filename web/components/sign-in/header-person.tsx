"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { HeaderSignInLink } from "@/components/sign-in/header-sign-in-link";
import type { SignedIn } from "@/lib/auth/who";
import { withBase } from "@/lib/base-path";

// The header's person: who is signed in, with Sign out, or a Sign in link.
// The header is in a layout, which stays as the browser moves between pages,
// so it asks again at each move: a session cut since shows signed out.
export function HeaderPerson({ first }: { first: SignedIn }) {
  const [person, setPerson] = useState(first);
  const path = usePathname();
  const shown = useRef(path);
  useEffect(() => {
    if (shown.current === path) return;
    shown.current = path;
    const asked = new AbortController();
    fetch(withBase("/auth/viewer"), { cache: "no-store", signal: asked.signal })
      .then((answer) => (answer.ok ? (answer.json() as Promise<{ person: SignedIn }>) : undefined))
      .then((said) => said && setPerson(said.person))
      .catch(() => {});
    return () => asked.abort();
  }, [path]);

  if (!person) return <HeaderSignInLink />;
  return (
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
  );
}
