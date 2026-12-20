import type { Metadata } from "next";
import { SetView } from "@/components/builds/sets-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { fixtureViewer, forPage } from "@/lib/fixture-labd";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/builds/sets/[name]">): Promise<Metadata> {
  return { title: `Package set ${(await params).name} · Omarchy Mac Lab` };
}

// One package set, for Maintainers. A set never changes; the page is asked
// again all the same, as who may see it can.
export default async function SetPage({ params }: PageProps<"/builds/sets/[name]">) {
  const { name } = await params;
  const viewer = fixtureViewer();
  const shown = forPage(await load({ viewer, name }), viewer, `/builds/sets/${encodeURIComponent(name)}`);
  if ("sentence" in shown) {
    return (
      <LabPage title={name} crumbs={[{ label: "Builds", href: "/builds" }]}>
        <Unanswered sentence={shown.sentence} />
      </LabPage>
    );
  }
  return (
    <>
      <Refresh />
      <SetView set={shown.data} />
    </>
  );
}
