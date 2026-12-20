// While labd answers: the page's frame, and a word for a screen reader.
export default function Loading() {
  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16" aria-busy="true">
      <p role="status" className="text-muted-foreground">
        Asking the lab about this Mac…
      </p>
      <div className="grid gap-4 md:grid-cols-2" aria-hidden="true">
        <div className="lab-panel h-40" />
        <div className="lab-panel h-40" />
      </div>
    </main>
  );
}
