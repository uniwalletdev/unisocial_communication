import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "UniSocial – Back Office",
  description: "Connect every social account, publish everywhere and turn posts into sales.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
