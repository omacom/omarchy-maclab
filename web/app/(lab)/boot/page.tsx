import type { Metadata } from "next";
import { BootView } from "@/components/boot/boot-view";
import { LabPage, Unanswered } from "@/components/lab-page";
import { Refresh } from "@/components/refresh";
import { bootIt, crashIt } from "./actions";
import { readPage } from "./data";

export const metadata: Metadata = { title: "Boot a kernel · Omarchy Mac Lab" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

// Boot a kernel, for the M team and up; ?mac= chooses the Mac, and a build's
// page names its artifact with ?sha=.
export default async function BootPage({ searchParams }: PageProps<"/boot">) {
  const q = await searchParams;
  const mac = one(q.mac);
  const sha = one(q.sha);
  const back = `/boot${mac || sha ? `?${new URLSearchParams({ ...(mac && { mac }), ...(sha && { sha }) })}` : ""}`;
  const shown = await readPage(back, mac, sha);
  if ("sentence" in shown) {
    return (
      <LabPage title="Boot a kernel" crumbs={[{ label: "Jobs", href: "/jobs" }]}>
        <Unanswered sentence={shown.sentence} />
      </LabPage>
    );
  }
  return (
    <>
      <Refresh />
      <BootView data={shown.data} boot={bootIt} crash={crashIt} />
    </>
  );
}
