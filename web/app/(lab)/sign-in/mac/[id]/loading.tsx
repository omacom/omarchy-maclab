import { PageLoading } from "@/components/live/loading";

export default function Loading() {
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <PageLoading title="Lab sign-in" />
    </main>
  );
}
