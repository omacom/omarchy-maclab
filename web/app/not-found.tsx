import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto grid max-w-5xl gap-2 px-(--shell-gutter) pt-(--page-top)">
      <h1 className="text-page-title">Not found</h1>
      <p className="text-ink-secondary">The lab has no page at this address.</p>
      <p>
        <Link href="/" className="text-link underline underline-offset-2 hover:text-link-hover">
          Back to the lab
        </Link>
      </p>
    </main>
  );
}
