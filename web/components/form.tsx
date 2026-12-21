import NextForm from "next/form";
import type { ComponentProps } from "react";

export default function Form(props: Omit<ComponentProps<typeof NextForm>, "prefetch">) {
  return <NextForm {...props} prefetch={false} />;
}
