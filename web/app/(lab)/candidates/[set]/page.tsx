import type { Metadata } from "next";
import { CandidateView } from "@/components/candidates/candidates-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { readPage } from "./data";

export async function generateMetadata({ params }: PageProps<"/candidates/[set]">): Promise<Metadata> {
  return { title: `Candidate set ${(await params).set} · Omarchy Mac Lab` };
}

// One candidate set, for anyone.
export default async function CandidatePage({ params }: PageProps<"/candidates/[set]">) {
  const { set } = await params;
  const shown = await readPage(`/candidates/${encodeURIComponent(set)}`, set);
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
