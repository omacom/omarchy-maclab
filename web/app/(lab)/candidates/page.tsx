import type { Metadata } from "next";
import { CandidatesView } from "@/components/candidates/candidates-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { fixtureViewer, forPage } from "@/lib/fixture-labd";
import { load } from "./data";

export const metadata: Metadata = { title: "Candidate sets · Omarchy Mac Lab" };

// Candidate sets, for anyone.
export default async function CandidatesPage() {
  const viewer = fixtureViewer();
  const shown = forPage(await load({ viewer }), viewer, "/candidates");
  if ("sentence" in shown) {
    return (
      <LabPage title="Candidate sets">
        <Unanswered sentence={shown.sentence} />
      </LabPage>
    );
  }
  return (
    <>
      <Refresh />
      <CandidatesView page={shown.data} />
    </>
  );
}
