import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

// The web's sign-in page, coming back to this address after (ticket 144).
export function SignInLink({ back, children }: { back: string; children: string }) {
  return (
    <Link href={`/sign-in?return=${encodeURIComponent(back)}`} className={buttonVariants()}>
      {children}
    </Link>
  );
}
