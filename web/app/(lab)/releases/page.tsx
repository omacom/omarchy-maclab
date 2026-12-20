import type { Metadata } from "next";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { ReleasesView } from "@/components/releases/releases-view";
import { fixtureViewer, forPage } from "@/lib/fixture-labd";
import { promoteMac, recordVerdict } from "./actions";
import { load } from "./data";

export const metadata: Metadata = { title: "Releases · Omarchy Mac Lab" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// Releases, for the M team and up.
export default async function ReleasesPage({ searchParams }: PageProps<"/releases">) {
  const open = one((await searchParams).open);
  const viewer = fixtureViewer();
  const shown = forPage(await load({ viewer, open }), viewer, open ? `/releases?open=${encodeURIComponent(open)}` : "/releases");
  if ("sentence" in shown) {
    return (
      <LabPage title="Releases">
        <Unanswered sentence={shown.sentence} />
      </LabPage>
    );
  }
  return (
    <>
      <Refresh />
      <ReleasesView data={shown.data} send={{ verdict: recordVerdict, promote: promoteMac }} />
    </>
  );
}
