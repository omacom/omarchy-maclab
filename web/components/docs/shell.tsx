import type { Nav } from "@/lib/docs/nav";
import { Sidebar } from "./sidebar";

// The docs shell: the pages on the left, the article in the middle, and what
// is on the page on the right, in the design's 21/58/21 columns.
export function DocsShell({
  nav,
  base,
  current,
  contents,
  children,
}: {
  nav: Nav;
  base: string;
  current?: { section: string; page: string };
  contents?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-[calc(100dvh-var(--shell-height))] lg:grid lg:grid-cols-(--docs-grid)">
      <div className="border-b bg-panel-doc-nav lg:border-r lg:border-b-0">
        <Sidebar nav={nav} base={base} current={current} />
      </div>
      <main id="content" className="min-w-0 px-(--article-inset) pt-6 pb-12">
        {children}
      </main>
      <div className="border-t bg-panel-doc-toc lg:border-t-0 lg:border-l">{contents}</div>
    </div>
  );
}
