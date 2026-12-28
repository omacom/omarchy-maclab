import { OmarchyMark } from "@/components/omarchy-mark";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

// The sign-in page: one button, a form that works without script, and why the
// last sign-in made no session, when one did not.
export function SignInForm({ back, said }: { back: string; said?: string }) {
  return (
    <main className="mx-auto grid w-full max-w-md justify-items-center gap-5 px-(--shell-gutter) pt-[clamp(3rem,14dvh,10rem)] pb-16 text-center">
      <OmarchyMark className="mb-2 size-16" />
      <h1 className="text-page-title">Sign in to Omarchy Mac Lab</h1>
      <p className="max-w-xs text-pretty text-ink-secondary">
        GitHub shares only your account ID and handle with the lab.
      </p>
      {said && (
        <Alert variant="warning" role="alert">
          <AlertDescription>{said}</AlertDescription>
        </Alert>
      )}
      <form method="post" action={"/auth/sign-in/social"} className="w-full max-w-xs">
        <input type="hidden" name="return" value={back} />
        <Button type="submit" className="h-10 w-full">Sign in with GitHub</Button>
      </form>
    </main>
  );
}
