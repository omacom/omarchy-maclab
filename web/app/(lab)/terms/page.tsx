import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TermsShown } from "@/components/terms/terms";
import { load } from "./data";

export const metadata: Metadata = { title: "Terms · Omarchy Mac Lab" };

export default async function TermsPage() {
  const view = await load();
  if (!view) notFound();
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <TermsShown view={view} />
    </main>
  );
}
