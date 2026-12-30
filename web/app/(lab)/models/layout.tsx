import { Refresh } from "@/components/results/refresh";

export default function ModelsLayout({ children }: LayoutProps<"/models">) {
  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      {children}
      <Refresh />
    </main>
  );
}
