import { redirect } from "next/navigation";
import { HomeShown } from "@/components/home/home";
import { shellData } from "@/lib/shell/data";
import { load } from "./data";

export default async function HomePage({ searchParams }: PageProps<"/">) {
  // Keep Home and its install line available from the navigation. Only the
  // bare Lab address changes destination. Sign-in return paths stay intact.
  if (!Object.keys(await searchParams).length && (await shellData()).fleet) redirect("/fleet?view=map");
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <HomeShown home={await load()} />
    </main>
  );
}
