// What a page shows while labd's answer is on its way: its title, and quiet
// panels where its parts will be.
export function PageLoading({ title }: { title: string }) {
  return (
    <div className="grid gap-6" aria-busy="true">
      <h1 className="text-page-title font-medium tracking-heading">{title}</h1>
      <p role="status" className="text-ui text-muted-foreground">
        Asking the lab…
      </p>
      <div className="lab-panel h-40 animate-pulse motion-reduce:animate-none" />
      <div className="lab-panel h-40 animate-pulse motion-reduce:animate-none" />
    </div>
  );
}
