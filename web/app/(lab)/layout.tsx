import { LabFooter } from "@/components/lab-footer";
import { LabHeader } from "@/components/lab-header";

// The Lab address's pages, under its top bar and over its footer.
export default function LabLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-dvh flex-col">
      <LabHeader />
      <div className="flex-1">{children}</div>
      <LabFooter />
    </div>
  );
}
