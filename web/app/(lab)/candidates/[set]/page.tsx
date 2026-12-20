import type { Metadata } from "next";
import { CandidateView } from "@/components/candidates/candidates-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { fixtureViewer, forPage } from "@/lib/fixture-labd";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/candidates/[set]">): Promise<Metadata> {
  return { title: `Candidate set ${(await params).set} · Omarchy Mac Lab` };
}

// One candidate set, for anyone.
export default async function CandidatePage({ params }: PageProps<"/candidates/[set]">) {
  const { set } = await params;
  const viewer = fixtureViewer();
  const shown = forPage(await load({ viewer, set }), viewer, `/candidates/${encodeURIComponent(set)}`);
  if ("sentence" in shown) {
    return (
      <LabPage title={`Candidate set ${set}`} crumbs={[{ label: "Candidate sets", href: "/candidates" }]}>
        <Unanswered sentence={shown.sentence} />
      </LabPage>
    );
  }
  return (
    <>
      <Refresh />
      <CandidateView page={shown.data} />
    </>
  );
}
