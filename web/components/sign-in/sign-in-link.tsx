import Link from "@/components/link";
import { buttonVariants } from "@/components/ui/button";

// The web's sign-in page (ticket 144), coming back to this address after.
export function SignInLink({ back, children }: { back: string; children: string }) {
  return (
    <Link href={`/sign-in?return=${encodeURIComponent(back)}`} className={buttonVariants()}>
      {children}
    </Link>
  );
}
