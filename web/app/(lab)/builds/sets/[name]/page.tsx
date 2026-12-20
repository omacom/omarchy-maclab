import type { Metadata } from "next";
import { SetView } from "@/components/builds/sets-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { fixtureViewer, forPage } from "@/lib/fixture-labd";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/builds/sets/[name]">): Promise<Metadata> {
  return { title: `Package set ${(await params).name} · Omarchy Mac Lab` };
}

// One package set, for Maintainers. A set never changes, so the page is not
// asked again.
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
  return <SetView set={shown.data} />;
}
