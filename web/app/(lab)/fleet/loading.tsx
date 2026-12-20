// While labd answers: the page's frame, and a word for a screen reader.
export default function Loading() {
  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16" aria-busy="true">
      <h1 className="text-page-title">Fleet</h1>
      <p role="status" className="text-muted-foreground">
        Asking the lab for its Macs…
      </p>
      <div className="grid gap-px" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-(--table-row) rounded-md bg-surface-card" />
        ))}
      </div>
    </main>
  );
}
