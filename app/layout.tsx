import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/source-serif-4";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import { tagline } from "./tagline";
import "./globals.css";

export const metadata: Metadata = {
  title: "Mistlock",
  description: tagline,
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#0b141d", interactiveWidget: "resizes-content" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
