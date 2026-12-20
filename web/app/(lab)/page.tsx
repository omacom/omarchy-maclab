import { HomeShown } from "@/components/home/home";
import { load } from "./data";

export default async function HomePage() {
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <HomeShown home={await load()} />
    </main>
  );
}
