import Link from "@/components/link";

// What a page shows in place of labd's answer: the sign-in page's word for a
// signed-out viewer (the sign-in itself is ticket 144's), or labd's sentence
// when it could not answer.
export function SignInFirst() {
  return (
    <main className="mx-auto grid max-w-xl gap-2 px-(--shell-gutter) pt-(--page-top)">
      <h1 className="text-page-title">Sign in to see this page</h1>
      <p className="text-ink-secondary">
        This page is for people the lab knows. <Link href="/sign-in" className="text-link hover:text-link-hover">Sign in with GitHub</Link>.
      </p>
    </main>
  );
}

export function NotAnswered({ sentence }: { sentence: string }) {
  return (
    <div role="alert" className="lab-panel grid gap-1 [--panel-bg:var(--panel-warning)]">
      <p className="text-panel font-medium">The lab could not answer</p>
      <p className="text-ink-body">{sentence} The page asks again by itself.</p>
    </div>
  );
}
