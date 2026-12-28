import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LoadFailed } from "@/components/load-failed";
import { AccountView } from "@/components/me/account";
import { fixtureNamed } from "@/lib/fixtures";
import * as actions from "./actions";
import { load } from "./data";

export const metadata: Metadata = { title: "My account" };

export default async function MePage({ searchParams }: PageProps<"/me">) {
  const loaded = await load(fixtureNamed((await searchParams).fixture, "volunteer"));
  if (!loaded) notFound();
  return (
    <main className="mx-auto max-w-5xl px-(--shell-gutter) pt-(--page-top) pb-16">
      {"failed" in loaded ? (
        <LoadFailed title="My account" said={loaded.failed} />
      ) : (
        <AccountView
          key={loaded.data.account.handle}
          data={loaded.data}
          actions={{
            makeToken: actions.makeToken,
            renewToken: actions.renewToken,
            revokeToken: actions.revokeToken,
            signMacOut: actions.signMacOut,
            endSession: actions.endSession,
            signOutEverywhere: actions.signOutEverywhere,
            endAllAccess: actions.endAllAccess,
            forget: actions.forget,
            acceptTerms: actions.acceptTerms,
          }}
        />
      )}
    </main>
  );
}
