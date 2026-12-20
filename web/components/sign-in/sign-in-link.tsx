"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

const className = "text-link hover:text-link-hover";

// The header's Sign in link, coming back to the page the browser is on now:
// the header is in a layout, which stays as the browser moves between pages.
function Here() {
  const path = usePathname();
  const query = useSearchParams().toString();
  const page = query ? `${path}?${query}` : path;
  const href = page.startsWith("/sign-in") ? "/sign-in" : `/sign-in?return=${encodeURIComponent(page)}`;
  return (
    <Link href={href} className={className}>
      Sign in
    </Link>
  );
}

export function SignInLink() {
  return (
    <Suspense
      fallback={
        <Link href="/sign-in" className={className}>
          Sign in
        </Link>
      }
    >
      <Here />
    </Suspense>
  );
}
