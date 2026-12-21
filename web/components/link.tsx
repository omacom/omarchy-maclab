import NextLink from "next/link";
import type { ComponentProps } from "react";

export default function Link(props: Omit<ComponentProps<typeof NextLink>, "prefetch">) {
  return <NextLink {...props} prefetch={false} />;
}
