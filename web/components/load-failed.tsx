import { TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

// A page labd did not give: its sentence, as it said it.
export function LoadFailed({ title, said }: { title: string; said: string }) {
  return (
    <div className="grid gap-6">
      <h1 className="text-page-title font-medium tracking-heading">{title}</h1>
      <Alert variant="warning">
        <TriangleAlert aria-hidden="true" />
        <AlertTitle>The lab could not show this page</AlertTitle>
        <AlertDescription>{said}</AlertDescription>
      </Alert>
    </div>
  );
}
