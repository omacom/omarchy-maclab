import { LabHeader } from "@/components/lab-header";

// The Lab address's pages, under its top bar.
export default function LabLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <LabHeader />
      {children}
    </>
  );
}
