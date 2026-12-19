import { ArrowLeft, ArrowRight, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { ArticleBody } from "@/components/docs/article-body";
import { Contents } from "@/components/docs/contents";
import { DocsShell } from "@/components/docs/shell";
import { lastChanged, pageFile, readPage } from "@/lib/docs/folder";
import { find, type NavPage } from "@/lib/docs/nav";
import { docsForRequest, docsRequest } from "@/lib/docs/request";

// A docs page, or the docs' front page: index.html if there is one, else the
// list of the pages.
const pageFor = cache(async (slug: string[]) => {
  const [{ base }, docs] = await Promise.all([docsRequest(), docsForRequest()]);
  if (slug.length === 0) {
    const article = docs.home ? await readPage(docs.folder, undefined, base) : undefined;
    return { base, docs, article, found: undefined };
  }
  if (slug.length === 1) {
    const section = docs.nav.sections.find((entry) => entry.folder === slug[0]);
    if (section) redirect(`${base}/${section.folder}/${section.pages[0].page}`);
    notFound();
  }
  const found = slug.length === 2 ? find(docs.nav, slug[0], slug[1]) : undefined;
  if (!found) notFound();
  const article = await readPage(docs.folder, { section: found.page.section, page: found.page.page }, base);
  if (!article) notFound();
  return { base, docs, article, found };
});

export async function generateMetadata({ params }: PageProps<"/docs/[[...slug]]">): Promise<Metadata> {
  const { found, article } = await pageFor((await params).slug ?? []);
  return found ? { title: found.page.title } : { title: { absolute: article?.title ? `${article.title} · Omarchy Mac Docs` : "Omarchy Mac Docs" } };
}

export default async function DocsPage({ params }: PageProps<"/docs/[[...slug]]">) {
  const { base, docs, article, found } = await pageFor((await params).slug ?? []);
  const at = found ? { section: found.page.section, page: found.page.page } : undefined;
  const changed = article ? await lastChanged(docs.folder, pageFile(docs.folder, at)) : undefined;

  return (
    <DocsShell nav={docs.nav} base={base} current={at} contents={article ? <Contents headings={article.headings} /> : null}>
      <nav aria-label="Breadcrumb" className="mb-4">
        <ol className="flex flex-wrap items-center gap-2 text-caption text-ink-secondary">
          <li>
            {found ? (
              <Link href={base || "/"} className="hover:text-ink-primary">
                Docs
              </Link>
            ) : (
              <span aria-current="page">Docs</span>
            )}
          </li>
          {found ? (
            <>
              <li className="flex items-center gap-2">
                <ChevronRight aria-hidden="true" />
                {found.section.title}
              </li>
              <li className="flex items-center gap-2">
                <ChevronRight aria-hidden="true" />
                <span aria-current="page">{found.page.title}</span>
              </li>
            </>
          ) : null}
        </ol>
      </nav>

      {article ? (
        <article>
          {article.title ? null : <h1 className="mb-1 text-article-title font-medium">{found?.page.title ?? "Docs"}</h1>}
          <ArticleBody tree={article.tree} />
        </article>
      ) : (
        <FrontPage docs={docs} base={base} />
      )}

      {changed ? (
        <p className="mt-8 text-caption text-muted-foreground">
          Last changed <time dateTime={changed}>{day(changed)}</time>
        </p>
      ) : null}

      {found && (found.previous || found.next) ? (
        <nav aria-label="Previous and next" className="mt-4 flex max-w-(--prose-width) justify-between gap-4 border-t pt-4">
          {found.previous ? <Neighbour page={found.previous} base={base} rel="previous" /> : <span />}
          {found.next ? <Neighbour page={found.next} base={base} rel="next" /> : null}
        </nav>
      ) : null}
    </DocsShell>
  );
}

function FrontPage({ docs, base }: { docs: Awaited<ReturnType<typeof docsForRequest>>; base: string }) {
  return (
    <article>
      <h1 className="mb-1 text-article-title font-medium">Docs</h1>
      <p className="my-2 text-article text-ink-body">How to use Omarchy Mac Lab, and how it works.</p>
      {docs.nav.sections.length === 0 ? <p className="my-2 text-article text-ink-secondary">There are no pages yet.</p> : null}
      {docs.nav.sections.map((section) => (
        <section key={section.folder} aria-labelledby={`_front-${section.folder}`}>
          <h2 id={`_front-${section.folder}`} className="mt-6 mb-2 text-section font-medium">
            {section.title}
          </h2>
          <ul className="my-2 list-disc pl-6 text-article">
            {section.pages.map((page) => (
              <li key={page.page} className="my-1">
                <Link href={`${base}/${page.section}/${page.page}`} className="text-link underline underline-offset-2 hover:text-link-hover">
                  {page.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </article>
  );
}

function Neighbour({ page, base, rel }: { page: NavPage; base: string; rel: "previous" | "next" }) {
  const next = rel === "next";
  return (
    <Link href={`${base}/${page.section}/${page.page}`} rel={rel === "previous" ? "prev" : "next"} className={`group grid gap-0.5 ${next ? "ml-auto text-right" : ""}`}>
      <span className="text-caption text-muted-foreground">{next ? "Next" : "Previous"}</span>
      <span className="flex items-center gap-2 text-ui font-medium group-hover:text-brand">
        {next ? null : <ArrowLeft aria-hidden="true" />}
        {page.title}
        {next ? <ArrowRight aria-hidden="true" /> : null}
      </span>
    </Link>
  );
}

// "2026-12-19" as "19 December 2026".
function day(date: string) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}
