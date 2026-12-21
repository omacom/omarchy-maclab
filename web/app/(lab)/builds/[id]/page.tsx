import type { Metadata } from "next";
import { BuildView } from "@/components/builds/build-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { cancelBuild, followLog } from "./actions";
import { readPage } from "./data";

export async function generateMetadata({ params }: PageProps<"/builds/[id]">): Promise<Metadata> {
  return { title: `Build ${(await params).id} · Omarchy Mac Lab` };
}

// One build, for Maintainers.
export default async function BuildPage({ params }: PageProps<"/builds/[id]">) {
  const { id } = await params;
  const shown = await readPage(`/builds/${encodeURIComponent(id)}`, id);
  if ("sentence" in shown) {
    return (
      <LabPage title={`Build ${id}`} crumbs={[{ label: "Builds", href: "/builds" }]}>
        <Unanswered sentence={shown.sentence} />
      </LabPage>
    );
  }
  return (
    <>
      <Refresh />
      <BuildView page={shown.data} cancel={cancelBuild.bind(null, id)} more={followLog} />
    </>
  );
}
