import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LendView } from "@/components/lend/lend";
import { LoadFailed } from "@/components/load-failed";
import { fixtureNamed } from "@/lib/fixtures";
import * as actions from "./actions";
import { loadLend } from "./data";

export const metadata: Metadata = { title: "Lend a Mac" };

export default async function LendPage({ searchParams }: PageProps<"/lend">) {
  const loaded = await loadLend(fixtureNamed((await searchParams).fixture, "leave"));
  if (!loaded) notFound();
  return (
    <main className="mx-auto max-w-5xl px-(--shell-gutter) pt-(--page-top) pb-16">
      {"failed" in loaded ? (
        <LoadFailed title="Lend a Mac" said={loaded.failed} />
      ) : (
        <LendView
          data={loaded.data}
          actions={{
            requestToLend: actions.requestToLend,
            withdraw: actions.withdraw,
            checkCode: actions.checkCode,
            approve: actions.approve,
            cancel: actions.cancel,
          }}
        />
      )}
    </main>
  );
}
