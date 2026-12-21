import { LabHeader } from "@/components/lab-header";

export default function LabLayout({ children }: LayoutProps<"/">) {
  return <LabHeader>{children}</LabHeader>;
}
