import Link from "@/components/link";
import { DocsShell } from "@/components/docs/shell";
import { docsForRequest, docsRequest } from "@/lib/docs/request";

// What the Docs address shows for a page it does not have, inside its top bar.
export async function DocsNotFound() {
  const [{ base }, docs] = await Promise.all([docsRequest(), docsForRequest()]);
  return (
    <DocsShell nav={docs.nav} base={base}>
      <h1 className="mb-1 text-article-title font-medium">Not found</h1>
      <p className="my-2 text-article text-ink-secondary">The docs have no page at this address.</p>
      <p className="my-2 text-article">
        <Link href={base || "/"} className="text-link underline underline-offset-2 hover:text-link-hover">
          The docs&apos; front page
        </Link>
      </p>
    </DocsShell>
  );
}
