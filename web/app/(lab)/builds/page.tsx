import type { Metadata } from "next";
import { BuildsView } from "@/components/builds/builds-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { fixtureViewer, forPage } from "@/lib/fixture-labd";
import { load } from "./data";

export const metadata: Metadata = { title: "Builds · Omarchy Mac Lab" };

// Builds, for Maintainers.
export default async function BuildsPage() {
  const viewer = fixtureViewer();
  const shown = forPage(await load({ viewer }), viewer, "/builds");
  if ("sentence" in shown) {
    return (
      <LabPage title="Builds">
        <Unanswered sentence={shown.sentence} />
      </LabPage>
    );
  }
  return (
    <>
      <Refresh />
      <BuildsView builds={shown.data} />
    </>
  );
}
