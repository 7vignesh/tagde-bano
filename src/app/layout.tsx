import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tagde Bano",
  description: "Your gym bro who makes sure you show up.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
