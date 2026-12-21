"use client";

import Link from "@/components/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

const className = "text-link hover:text-link-hover";

// The header's Sign in link, coming back to the page the browser is on now:
// the header is in a layout, which stays as the browser moves between pages.
function Here() {
  const path = usePathname();
  const query = useSearchParams().toString();
  const page = query ? `${path}?${query}` : path;
  // The sign-in page itself returns home; a Mac's sign-in (/sign-in/mac/…)
  // is a page like any other.
  const href = path === "/sign-in" ? "/sign-in" : `/sign-in?return=${encodeURIComponent(page)}`;
  return (
    <Link href={href} className={className}>
      Sign in
    </Link>
  );
}

export function HeaderSignInLink() {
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
