"use client";

import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

// The Results section's own pages. Compares are not among them: their list
// is a Maintainer's, linked from what labd shows a Maintainer, and a
// published Compare is reached by its link.
const pages = [
  { href: "/results", label: "Matrix" },
  { href: "/results/models", label: "Models" },
  { href: "/results/features", label: "Features" },
  { href: "/results/gaps", label: "Gaps" },
  { href: "/results/aurora", label: "Aurora" },
  { href: "/results/reports", label: "Reports" },
  { href: "/results/data", label: "Data" },
];

export function ResultsNav() {
  const path = usePathname();
  const current = (href: string) => (href === "/results" ? path === href : path === href || path.startsWith(`${href}/`));
  return (
    <nav aria-label="Results" className="border-b">
      <ul className="flex flex-wrap gap-x-5 gap-y-1">
        {pages.map(({ href, label }) => (
          <li key={href}>
            <Link
              href={href}
              aria-current={current(href) ? "page" : undefined}
              className={cn(
                "-mb-px inline-flex h-10 items-center border-b-2 border-transparent text-ui",
                current(href) ? "border-rule-active font-medium text-brand" : "text-ink-secondary hover:text-foreground",
              )}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
