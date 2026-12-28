import type { Metadata } from "next";
import Link from "@/components/link";
import { DocsShell } from "@/components/docs/shell";
import { searchIndex } from "@/lib/docs/folder";
import { docsForRequest, docsRequest } from "@/lib/docs/request";
import { search } from "@/lib/docs/search";

export const metadata: Metadata = { title: "Search" };

// The docs' search: the pages are searched here, in the web, and nowhere else.
export default async function DocsSearch({ searchParams }: PageProps<"/docs/search">) {
  const asked = (await searchParams).q;
  const query = (Array.isArray(asked) ? asked[0] : asked)?.slice(0, 200) ?? "";
  const [{ base }, docs] = await Promise.all([docsRequest(), docsForRequest()]);
  const found = query.trim() ? search(await searchIndex(docs, base), query) : [];

  return (
    <DocsShell nav={docs.nav} base={base}>
      <h1 className="mb-1 text-article-title font-medium">Search</h1>
      <p role="status" className="my-2 text-article text-ink-secondary">
        {!query.trim()
          ? "Type a word in the search field to find the pages that have it."
          : found.length === 0
            ? `No page has “${query}”.`
            : `${found.length === 1 ? "One page has" : `${found.length} pages have`} “${query}”.`}
      </p>
      {found.length > 0 ? (
        <ol className="mt-4 grid max-w-(--prose-width) gap-4">
          {found.map((page) => (
            <li key={page.href} className="grid gap-1">
              <Link href={page.href} className="text-ui font-medium text-link underline underline-offset-2 hover:text-link-hover">
                {page.title}
              </Link>
              <span className="text-caption text-ink-secondary">{page.section}</span>
              <p className="text-article text-ink-body">{page.excerpt}</p>
            </li>
          ))}
        </ol>
      ) : null}
    </DocsShell>
  );
}
