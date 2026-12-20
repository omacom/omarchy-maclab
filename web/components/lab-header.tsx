import Link from "next/link";

// The Lab address's top bar. The Docs address has its own
// (components/docs/docs-header.tsx).
export function LabHeader() {
  return (
    <header className="flex h-(--shell-height) items-center border-b px-(--shell-gutter)">
      <Link href="/" className="text-panel font-medium tracking-heading">
        Omarchy Mac Lab
      </Link>
    </header>
  );
}
