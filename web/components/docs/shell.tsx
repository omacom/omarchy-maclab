import type { Nav } from "@/lib/docs/nav";
import { PagesToggle } from "./pages-toggle";
import { Sidebar } from "./sidebar";

// The docs shell: the pages on the left, the article in the middle, and what
// is on the page on the right, in the design's 21/58/21 columns. Narrower,
// the pages fold behind a button and the contents come above the article.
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
      <div className="border-b bg-panel-doc-nav py-2 lg:col-start-1 lg:row-start-1 lg:border-r lg:border-b-0 lg:py-0">
        <PagesToggle>
          <Sidebar nav={nav} base={base} current={current} />
        </PagesToggle>
      </div>
      <div className="bg-panel-doc-toc max-lg:border-b lg:col-start-3 lg:row-start-1 lg:border-l">{contents}</div>
      <main id="_content" className="min-w-0 px-(--article-inset) pt-6 pb-12 max-sm:px-(--shell-gutter) lg:col-start-2 lg:row-start-1">
        {children}
      </main>
    </div>
  );
}
