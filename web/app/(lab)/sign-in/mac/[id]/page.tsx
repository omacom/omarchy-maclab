import type { Metadata } from "next";
import { SignInPage } from "@/components/sign-in/sign-in-page";
import { approveSignIn } from "./actions";
import { load } from "./data";

// The address is the sign-in's secret: no link from the page names it to
// another host.
export const metadata: Metadata = { title: "Lab sign-in · Omarchy Mac Lab", referrer: "no-referrer" };

export default async function LabSignInPage({ params }: PageProps<"/sign-in/mac/[id]">) {
  const { id } = await params;
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <SignInPage view={await load(id)} approve={approveSignIn.bind(null, id)} back={`/sign-in/mac/${id}`} />
    </main>
  );
}
