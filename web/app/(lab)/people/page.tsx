import type { Metadata } from "next";
import { LabPage, Unanswered } from "@/components/lab-page";
import { PeopleView } from "@/components/people/people-view";
import { Refresh } from "@/components/refresh";
import { fixtureViewer, forPage } from "@/lib/fixture-labd";
import { peopleAct } from "./actions";
import { load } from "./data";

export const metadata: Metadata = { title: "People · Omarchy Mac Lab" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// People, for Maintainers. labd answers anyone else "not found", and a
// viewer signed out goes to sign in.
export default async function PeoplePage({ searchParams }: PageProps<"/people">) {
  const q = await searchParams;
  const kind = one(q.kind);
  const open = one(q.open);
  const viewer = fixtureViewer();
  const back = `/people${kind || open ? `?${new URLSearchParams({ ...(kind && { kind }), ...(open && { open }) })}` : ""}`;
  const shown = forPage(await load({ viewer, open }), viewer, back);
  if ("sentence" in shown) {
    return (
      <LabPage title="People">
        <Unanswered sentence={shown.sentence} />
      </LabPage>
    );
  }
  return (
    <>
      <Refresh />
      <PeopleView view={shown.data} kind={kind} send={peopleAct} />
    </>
  );
}
