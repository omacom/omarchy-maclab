import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LendConfirmView } from "@/components/lend/lend";
import { LoadFailed } from "@/components/load-failed";
import { fixtureNamed } from "@/lib/fixtures";
import * as actions from "../actions";
import { loadConfirm } from "../data";

export const metadata: Metadata = { title: "Confirm lending a Mac" };

export default async function LendConfirmPage({ searchParams }: PageProps<"/lend/confirm">) {
  const loaded = await loadConfirm(fixtureNamed((await searchParams).fixture, "confirm"));
  if (!loaded) notFound();
  return (
    <main className="mx-auto max-w-5xl px-(--shell-gutter) pt-(--page-top) pb-16">
      {"failed" in loaded ? (
        <LoadFailed title="Confirm lending a Mac" said={loaded.failed} />
      ) : (
        <LendConfirmView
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
