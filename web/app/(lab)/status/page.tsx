import type { Metadata } from "next";
import { StatusShown } from "@/components/status/status";
import { load } from "./data";

export const metadata: Metadata = { title: "Status · Omarchy Mac Lab" };

export default async function StatusPage() {
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <StatusShown view={await load()} />
    </main>
  );
}
