import Link from "next/link";
import { SearchBox } from "./search-box";

// The top bar of the Docs address: the wordmark, the Lab | Docs switch with
// Docs selected, and search. Nobody signs in here, so there is no account.
export function DocsHeader({ base, lab, query }: { base: string; lab: string; query?: string }) {
  return (
    <header className="flex h-(--shell-height) items-center gap-3 border-b px-(--shell-gutter) sm:gap-6">
      <Link href={base || "/"} className="text-panel font-medium tracking-heading whitespace-nowrap max-sm:text-ui">
        Omarchy Mac Docs
      </Link>
      <nav aria-label="Lab and Docs" className="flex rounded-md border border-input p-0.5 text-ui">
        <a href={lab} className="rounded-[4px] px-3 py-1 hover:bg-accent">
          Lab
        </a>
        <Link href={base || "/"} aria-current="page" className="rounded-[4px] bg-surface-selected px-3 py-1 font-medium">
          Docs
        </Link>
      </nav>
      <SearchBox action={`${base}/search`} query={query} />
    </header>
  );
}
