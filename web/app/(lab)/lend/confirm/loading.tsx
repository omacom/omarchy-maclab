import { PageLoading } from "@/components/page-loading";

export default function Loading() {
  return (
    <main className="mx-auto max-w-5xl px-(--shell-gutter) pt-(--page-top) pb-16">
      <PageLoading title="Confirm lending a Mac" />
    </main>
  );
}
