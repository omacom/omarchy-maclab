import Link from "@/components/link";
import { OmarchyMark } from "@/components/omarchy-mark";
import { SearchBox } from "./search-box";

// The top bar of the Docs address: the wordmark, the Lab | Docs switch with
// Docs selected, and search. Nobody signs in here, so there is no account.
export function DocsHeader({ base, lab }: { base: string; lab: string }) {
  return (
    <header className="flex h-(--shell-height) items-center gap-3 border-b px-(--shell-gutter) sm:gap-6">
      <Link href={base || "/"} className="flex shrink-0 items-center gap-2.5 text-panel font-medium tracking-heading whitespace-nowrap">
        <OmarchyMark />
        <span className="max-sm:sr-only">Omarchy Mac Docs</span>
      </Link>
      <nav aria-label="Lab and Docs" className="flex rounded-md border border-input p-0.5 text-ui">
        <a href={lab} className="rounded-[4px] px-3 py-1 hover:bg-accent">
          Lab
        </a>
        <Link href={base || "/"} aria-current="page" className="rounded-[4px] bg-surface-selected px-3 py-1 font-medium">
          Docs
        </Link>
      </nav>
      <SearchBox action={`${base}/search`} />
    </header>
  );
}
