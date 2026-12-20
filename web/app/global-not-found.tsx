import RootLayout from "./layout";
import NotFound, { isDocsMiss } from "./not-found";

export async function generateMetadata() {
  return { title: (await isDocsMiss()) ? "Not found · Omarchy Mac Docs" : "Not found · Omarchy Mac Lab" };
}

export default function GlobalNotFound() {
  return (
    <RootLayout>
      <NotFound />
    </RootLayout>
  );
}
