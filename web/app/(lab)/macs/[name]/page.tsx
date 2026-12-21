import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MacView, type Tab, tabs } from "@/components/fleet/mac-view";
import { LiveRefresh } from "@/components/live-refresh";
import { NotAnswered, SignInFirst } from "@/components/refused";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/macs/[name]">): Promise<Metadata> {
  return { title: `${(await params).name} · Omarchy Mac Lab` };
}

// A Mac's page, for whoever labd shows the Mac to: the M team and up any
// Mac, a Volunteer their own. To anyone else it is not there.
export default async function MacPage({ params, searchParams }: PageProps<"/macs/[name]">) {
  const { name } = await params;
  const { tab: asked, logs } = await searchParams;
  const tab: Tab = typeof asked === "string" && asked in tabs ? (asked as Tab) : "overview";
  const answer = await load(name, { journal: tab === "live", tab, logs: typeof logs === "string" ? logs : "journal" });
  if (answer.kind === "not-found") notFound();
  if (answer.kind === "sign-in") return <SignInFirst />;
  if (answer.kind === "error") {
    return (
      <main className="mx-auto grid max-w-5xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
        <LiveRefresh kinds={["device"]} />
        <h1 className="font-mono text-page-title">{name}</h1>
        <NotAnswered sentence={answer.sentence} />
      </main>
    );
  }
  const { page, acts, screen, journal } = answer.data;
  return <MacView page={page} acts={acts} tab={tab} screen={screen} journal={journal} />;
}
