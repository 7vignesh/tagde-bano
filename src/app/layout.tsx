import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tagde Bano",
  description:
    "An animated Indian gym bro who talks to you in your language, remembers you and gets you to the gym.",
};

export const viewport: Viewport = {
  themeColor: "#1d2028",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-[#1d2028]">{children}</body>
    </html>
  );
}
