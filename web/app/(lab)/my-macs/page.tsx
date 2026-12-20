import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LoadFailed } from "@/components/load-failed";
import { MyMacsView } from "@/components/my-macs/my-macs";
import { fixtureNamed } from "@/lib/fixtures";
import { acceptTerms, myMacAct, pressDone, setUpMacOS } from "./actions";
import { load } from "./data";

export const metadata: Metadata = { title: "My Macs" };

export default async function MyMacsPage({ searchParams }: PageProps<"/my-macs">) {
  const loaded = await load(fixtureNamed((await searchParams).fixture, "volunteer"));
  if (!loaded) notFound();
  return (
    <main className="mx-auto max-w-5xl px-(--shell-gutter) pt-(--page-top) pb-16">
      {"failed" in loaded ? (
        <LoadFailed title="My Macs" said={loaded.failed} />
      ) : (
        <MyMacsView data={loaded.data} actions={{ act: myMacAct, setUpMacOS, done: pressDone, acceptTerms }} />
      )}
    </main>
  );
}
