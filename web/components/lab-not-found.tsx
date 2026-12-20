import Link from "next/link";
import { LabFooter } from "./lab-footer";
import { LabHeader } from "./lab-header";

// What the Lab address shows for a page it does not have, or one labd's
// answers leave out.
export function LabNotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <LabHeader />
      <main className="mx-auto grid w-full max-w-5xl flex-1 content-start gap-2 px-(--shell-gutter) pt-(--page-top)">
        <h1 className="text-page-title">Not found</h1>
        <p className="text-ink-secondary">The lab has no page at this address.</p>
        <p>
          <Link href="/" className="text-link underline underline-offset-2 hover:text-link-hover">
            Back to the lab
          </Link>
        </p>
      </main>
      <LabFooter />
    </div>
  );
}
