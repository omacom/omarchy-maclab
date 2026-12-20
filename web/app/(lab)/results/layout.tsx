import { Refresh } from "@/components/results/refresh";
import { ResultsNav } from "@/components/results/nav";

// The Results section: the compatibility matrix, models, features, gaps,
// Aurora, reports, Compares and the data exports, for anyone (Compares as
// labd shows them).
export default function ResultsLayout({ children }: LayoutProps<"/results">) {
  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <ResultsNav />
      {children}
      <Refresh />
    </main>
  );
}
