import Link from "next/link";

// The Lab address's pages, under its top bar. The Docs address has its own
// (app/docs/layout.tsx).
export default function LabLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <header className="flex h-(--shell-height) items-center border-b px-(--shell-gutter)">
        <Link href="/" className="text-panel font-medium tracking-heading">
          Omarchy Mac Lab
        </Link>
      </header>
      {children}
    </>
  );
}
