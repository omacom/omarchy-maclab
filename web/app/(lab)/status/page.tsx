import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StatusShown } from "@/components/status/status";
import { load } from "./data";
import { StatusMain } from "./live";

export const metadata: Metadata = { title: "Status · Omarchy Mac Lab" };

export default async function StatusPage() {
  const view = await load();
  if (!view) notFound();
  return (
    <StatusMain>
      <StatusShown view={view} />
    </StatusMain>
  );
}
