// While labd answers: the page's frame, and a word for a screen reader.
export default function Loading() {
  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16" aria-busy="true">
      <h1 className="text-page-title">Job</h1>
      <p role="status" className="text-muted-foreground">
        Asking the lab for this job…
      </p>
      <div className="h-64 rounded-md bg-surface-card" aria-hidden="true" />
    </main>
  );
}
