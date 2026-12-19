import type { Metadata } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import { connection } from "next/server";
import "./globals.css";

// Geist and Geist Mono, from the files beside this one: no other host is
// asked for a font. globals.css names the two variables as its families.
const geist = localFont({
  src: "./fonts/Geist-Variable.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
});
const geistMono = localFont({
  src: "./fonts/GeistMono-Variable.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "Omarchy Mac Lab",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // No page is made ahead of its request: each carries its request's nonce.
  await connection();

  return (
    // Dark only. `dark` and `data-lab` are on the root so that a menu or a
    // dialog drawn outside the page shares the theme.
    <html lang="en" className={`dark ${geist.variable} ${geistMono.variable}`} data-lab="">
      <body>
        <header className="flex h-(--shell-height) items-center border-b px-(--shell-gutter)">
          <Link href="/" className="text-panel font-medium tracking-heading">
            Omarchy Mac Lab
          </Link>
        </header>
        {children}
      </body>
    </html>
  );
}
