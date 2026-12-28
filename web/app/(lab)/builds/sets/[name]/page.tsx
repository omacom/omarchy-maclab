import type { Metadata } from "next";
import { SetView } from "@/components/builds/sets-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { readPage } from "./data";

export async function generateMetadata({ params }: PageProps<"/builds/sets/[name]">): Promise<Metadata> {
  return { title: `Package set ${(await params).name} · Omarchy Mac Lab` };
}

// One package set, for Maintainers. A set never changes; the page is asked
// again all the same, as who may see it can.
export default async function SetPage({ params }: PageProps<"/builds/sets/[name]">) {
  const { name } = await params;
  const shown = await readPage(`/builds/sets/${encodeURIComponent(name)}`, name);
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
