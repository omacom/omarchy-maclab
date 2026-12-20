import RootLayout from "./layout";
import NotFound from "./not-found";

export const metadata = { title: "Not found · Omarchy Mac Lab" };

export default function GlobalNotFound() {
  return (
    <RootLayout>
      <NotFound />
    </RootLayout>
  );
}
