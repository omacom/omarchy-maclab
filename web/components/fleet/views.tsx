import { Globe2, List, Map } from "lucide-react";
import Link from "@/components/link";
import { query, type View } from "@/lib/fleet/list";

const views = [
  { projection: undefined, label: "Table", Icon: List },
  { projection: "globe", label: "3D", Icon: Globe2 },
  { projection: "map", label: "2D", Icon: Map },
] as const;

export function FleetViews({ view, fullscreen = false }: { view: View; fullscreen?: boolean }) {
  return (
    <nav className="flex self-center rounded-md border border-input p-1 text-ui" aria-label="Fleet view">
      {views.map(({ projection, label, Icon }) => {
        if (fullscreen && !projection) return null;
        return (
          <Link
            key={label}
            href={`/fleet${query({ ...view, projection, mac: "" })}`}
            scroll={!view.projection || !projection}
            aria-current={projection === view.projection ? "page" : undefined}
            className="flex items-center gap-2 rounded px-3 py-1 text-ink-secondary transition-colors hover:text-ink-primary aria-[current=page]:bg-muted aria-[current=page]:text-(--brand)"
          >
            <Icon size={16} aria-hidden />{label}
          </Link>
        );
      })}
    </nav>
  );
}
