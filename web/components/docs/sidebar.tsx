import { BookOpen, Cpu, Laptop, Layers, Package } from "lucide-react";
import Link from "@/components/link";
import type { Nav, icons } from "@/lib/docs/nav";
import { cn } from "@/lib/utils";

const icon: Record<(typeof icons)[number], typeof Laptop> = {
  laptop: Laptop,
  layers: Layers,
  package: Package,
  cpu: Cpu,
  book: BookOpen,
};

// The docs pages by section, the current one marked.
export function Sidebar({ nav, base, current }: { nav: Nav; base: string; current?: { section: string; page: string } }) {
  return (
    <nav aria-label="Docs pages" className="grid content-start gap-6 px-6 py-6">
      {nav.sections.map((section) => {
        const Icon = section.icon ? icon[section.icon] : undefined;
        const label = `_section-${section.folder}`;
        return (
          <div key={section.folder} className="grid gap-1">
            <p id={label} className="flex items-center gap-2 text-ui font-medium text-ink-primary">
              {Icon ? <Icon aria-hidden="true" /> : null}
              {section.title}
            </p>
            <ul aria-labelledby={label} className="grid gap-0.5">
              {section.pages.map((page) => {
                const here = current?.section === page.section && current.page === page.page;
                return (
                  <li key={page.page}>
                    <Link
                      href={`${base}/${page.section}/${page.page}`}
                      aria-current={here ? "page" : undefined}
                      className={cn(
                        "block rounded-md border-l-2 border-transparent py-1.5 pr-3 pl-6 text-caption text-ink-body hover:bg-accent",
                        here && "border-brand bg-surface-raised font-medium text-ink-primary",
                      )}
                    >
                      {page.title}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
