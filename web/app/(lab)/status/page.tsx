import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { LiveProvider } from "@/components/live/provider";
import { signInOn } from "@/lib/auth/settings";
import { whoIsSignedIn } from "@/lib/auth/who";
import { StatusShown } from "@/components/status/status";
import { load } from "./data";
import { StatusMain } from "./live";

export const metadata: Metadata = { title: "Status · Omarchy Mac Lab" };

export default async function StatusPage() {
  const [view, person] = await Promise.all([load(), signInOn() ? whoIsSignedIn(await headers()) : null]);
  if (!view) notFound();
  return (
    <LiveProvider role={person?.role}>
      <StatusMain>
        <StatusShown view={view} />
      </StatusMain>
    </LiveProvider>
  );
}
