import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

// The web's sign-in page (ticket 144), coming back to `back` after, if given.
export function SignInLink({ back, children }: { back?: string; children: string }) {
  return (
    <Link href={back ? `/sign-in?return=${encodeURIComponent(back)}` : "/sign-in"} className={buttonVariants()}>
      {children}
    </Link>
  );
}
