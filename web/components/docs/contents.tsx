"use client";

import { useEffect, useState } from "react";
import type { Heading } from "@/lib/docs/article";
import { cn } from "@/lib/utils";

// "On this page": the page's headings, the one being read marked.
export function Contents({ headings }: { headings: Heading[] }) {
  const [current, setCurrent] = useState(headings[0]?.id);

  useEffect(() => {
    const shown = new Map<string, boolean>();
    const elements = headings.flatMap(({ id }) => document.getElementById(id) ?? []);
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) shown.set(entry.target.id, entry.isIntersecting);
        const first = headings.find(({ id }) => shown.get(id));
        if (first) setCurrent(first.id);
      },
      { rootMargin: "0px 0px -60% 0px" },
    );
    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  }, [headings]);

  if (headings.length === 0) return null;
  return (
    <nav aria-labelledby="_on-this-page" className="grid content-start gap-3 px-6 py-6">
      <p id="_on-this-page" className="text-panel font-medium text-ink-primary">
        On this page
      </p>
      <ul className="grid gap-1">
        {headings.map((heading) => (
          <li key={heading.id}>
            <a
              href={`#${heading.id}`}
              onClick={() => setCurrent(heading.id)}
              aria-current={current === heading.id ? "location" : undefined}
              className={cn(
                "block border-l-2 border-transparent py-1 pl-4 text-caption text-ink-secondary hover:text-ink-primary",
                heading.depth === 3 && "pl-8",
                current === heading.id && "border-brand font-medium text-ink-primary",
              )}
            >
              {heading.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
