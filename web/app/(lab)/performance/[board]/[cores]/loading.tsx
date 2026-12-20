// While labd answers: the page's frame, and a word for a screen reader.
export default function Loading() {
  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16" aria-busy="true">
      <h1 className="text-page-title">Performance</h1>
      <p role="status" className="text-muted-foreground">
        Asking the lab for its figures…
      </p>
      <div className="grid gap-4 lg:grid-cols-(--performance-top)" aria-hidden="true">
        <div className="h-80 rounded-md bg-panel-latency" />
        <div className="h-80 rounded-md bg-panel-comparison" />
      </div>
    </main>
  );
}
