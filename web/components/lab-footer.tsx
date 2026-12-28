import Link from "@/components/link";

// The foot of every page of the Lab address: the terms and Status, for anyone.
export function LabFooter() {
  return (
    <footer className="border-t px-(--shell-gutter) py-4 text-caption text-muted-foreground">
      <nav aria-label="The lab" className="flex gap-4">
        <Link href="/terms" className="hover:text-foreground">
          Terms
        </Link>
        <Link href="/status" className="hover:text-foreground">
          Status
        </Link>
      </nav>
    </footer>
  );
}
