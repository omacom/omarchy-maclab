import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { withBase } from "@/lib/base-path";

// The sign-in page: one button, a form that works without script, and why the
// last sign-in made no session, when one did not.
export function SignInForm({ back, said }: { back: string; said?: string }) {
  return (
    <main className="mx-auto grid max-w-md gap-4 px-(--shell-gutter) pt-(--page-top) pb-16">
      <h1 className="text-page-title">Sign in</h1>
      <p className="text-ink-secondary">
        The lab learns who you are from GitHub: your account and its handle, and nothing else.
      </p>
      {said && (
        <Alert variant="warning" role="alert">
          <AlertDescription>{said}</AlertDescription>
        </Alert>
      )}
      <form method="post" action={withBase("/auth/sign-in/social")}>
        <input type="hidden" name="return" value={back} />
        <Button type="submit">Sign in with GitHub</Button>
      </form>
    </main>
  );
}
