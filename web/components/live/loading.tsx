// A page of the Lab address while labd's answer is on its way.
export function PageLoading({ title }: { title: string }) {
  return (
    <>
      <h1 className="text-page-title">{title}</h1>
      <p aria-busy="true" className="text-muted-foreground">
        Loading…
      </p>
    </>
  );
}
