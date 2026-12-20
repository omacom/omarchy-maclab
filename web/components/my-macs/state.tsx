// A Mac's state as labd words it (internal/server/page_macs.go, macState), behind the dot of its colour
// (docs/design/DESIGN.md, "States and words"). A state with no colour of its
// own is quiet text behind a hollow dot, or none.

const hollow = "border border-ink-quiet";
const dots: Record<string, string | undefined> = {
  Free: "bg-status-idle",
  Idle: "bg-status-idle",
  Leased: "bg-status-leased",
  "Running a job": "bg-status-leased",
  Booting: "bg-status-booting",
  "Needs hands": "bg-status-needs-hands",
  Recovering: "bg-status-recovering",
  "Not seen": undefined,
  "Left the lab": undefined,
  Offline: undefined,
  Left: undefined,
};

export function MacState({ state }: { state: string }) {
  const coloured = state in dots;
  const dot = coloured ? dots[state] : hollow;
  return (
    <span className="inline-flex items-center gap-2 text-caption">
      {dot ? <span aria-hidden="true" className={`size-(--dot-size) shrink-0 rounded-full ${dot}`} /> : null}
      <span className={dots[state] ? "text-ink-body" : "text-muted-foreground"}>{state}</span>
    </span>
  );
}
