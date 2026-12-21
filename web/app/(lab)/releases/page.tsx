import type { Metadata } from "next";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { ReleasesView } from "@/components/releases/releases-view";
import { promoteMac, recordVerdict } from "./actions";
import { readPage } from "./data";

export const metadata: Metadata = { title: "Releases · Omarchy Mac Lab" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// Releases, for the M team and up.
export default async function ReleasesPage({ searchParams }: PageProps<"/releases">) {
  const open = one((await searchParams).open);
  const shown = await readPage(open ? `/releases?open=${encodeURIComponent(open)}` : "/releases", open);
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
