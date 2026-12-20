import type { Metadata } from "next";
import { SetsView } from "@/components/builds/sets-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { fixtureViewer, forPage } from "@/lib/fixture-labd";
import { load } from "./data";

export const metadata: Metadata = { title: "Package sets · Omarchy Mac Lab" };

// Package sets, for Maintainers.
export default async function SetsPage() {
  const viewer = fixtureViewer();
  const shown = forPage(await load({ viewer }), viewer, "/builds/sets");
  if ("sentence" in shown) {
    return (
      <LabPage title="Package sets" crumbs={[{ label: "Builds", href: "/builds" }]}>
        <Unanswered sentence={shown.sentence} />
      </LabPage>
    );
  }
  return (
    <>
      <Refresh />
      <SetsView sets={shown.data} />
    </>
  );
}
