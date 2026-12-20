import { notFound, redirect } from "next/navigation";

// The link of a Notice, /my-macs/<name>: it leads to the Mac's card, or to
// its line among the Macs that left. It says nothing of whether a Mac of
// that name is there.
export default async function MyMacLink({ params }: PageProps<"/my-macs/[name]">) {
  const { name } = await params;
  if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(name)) notFound();
  redirect(`/my-macs#mac-${name}`);
}
