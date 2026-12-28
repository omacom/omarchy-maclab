import { notFound } from "next/navigation";
import { fixturesOn } from "@/lib/fixtures";
import { hasLabd } from "@/lib/labd/ahead";
import { FleetLive } from "./live";

export function fleetLayout(jobs: boolean) {
  return function Layout({ children }: { children: React.ReactNode }) {
    if (fixturesOn()) return children;
    if (!hasLabd()) notFound();
    return (
      <>
        <FleetLive jobs={jobs} />
        {children}
      </>
    );
  };
}
