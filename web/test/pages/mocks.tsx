// What the pages' render tests stand in for: Next's router, which only runs
// inside the app, and its Link, which needs that router.

import type { ReactNode } from "react";
import { vi } from "vitest";

export const router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() };

export class NotFound extends Error {}

export const navigation = {
  useRouter: () => router,
  notFound: () => {
    throw new NotFound("not found");
  },
};

export function Link({ href, children, ...rest }: { href: string; children: ReactNode } & Record<string, unknown>) {
  delete rest.prefetch;
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}
