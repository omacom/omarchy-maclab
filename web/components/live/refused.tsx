import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

// labd's sentence where a page's data would be: what it refused, and why, as
// it said it.
export function Refused({ title = "The lab refused this", sentence, children }: { title?: string; sentence: string; children?: ReactNode }) {
  return (
    <Alert variant="warning" role="alert">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{sentence}</AlertDescription>
      {children && <AlertDescription>{children}</AlertDescription>}
    </Alert>
  );
}
