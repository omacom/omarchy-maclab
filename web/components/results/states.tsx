import Link from "@/components/link";
import { Button } from "@/components/ui/button";

// A page's states besides its data: failed and not found. Not found says
// nothing of whether the thing exists for someone else. There is no loading
// state: a page sends nothing before labd has answered, so that "not found"
// goes out as a 404 (Next answers 200 once a loading boundary has streamed).

export function Failed({ retry }: { retry?: () => void }) {
  return (
    <div role="alert" className="grid justify-items-start gap-3">
      <h1 className="text-page-title">The lab could not show this page</h1>
      <p className="text-ink-secondary">labd did not answer. Nothing was changed.</p>
      {retry ? (
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function Missing() {
  return (
    <div className="grid justify-items-start gap-3">
      <h1 className="text-page-title">Not found</h1>
      <p className="text-ink-secondary">The lab has nothing at this address.</p>
      <Link href="/results" className="text-link underline underline-offset-2 hover:text-link-hover">
        The compatibility matrix
      </Link>
    </div>
  );
}
