import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Connect your accounts – UniSocial",
  description: "Approve access to your social accounts. Your password is never shared.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ConnectLayout({ children }: { children: React.ReactNode }) {
  return children;
}
