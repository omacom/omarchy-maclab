import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Models } from "@/components/models/models";
import { filters } from "@/lib/results/read";
import { load } from "./data";

export const metadata: Metadata = {
  title: "Models · Omarchy Mac Lab",
  description: "Explore Apple Silicon Mac support by model, kernel and date, including sleep and wake tests.",
};

export default async function ModelsPage({ searchParams }: PageProps<"/models">) {
  const search = await searchParams;
  const page = await load(search);
  if (!page) notFound();
  return (
    <Models
      signedIn={page.signedIn}
      models={page.Support ?? []}
      releases={page.Channels ?? []}
      today={page.Today}
      agreement={page.Agreement}
      initial={filters(search, ["view", "channel", "date", "metric", "extended", "gaps", "board", "config", "desktops"])}
    />
  );
}
