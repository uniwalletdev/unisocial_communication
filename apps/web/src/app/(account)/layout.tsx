import { ClerkProvider } from "@clerk/nextjs";
import { CLERK, clerkLook } from "@/lib/clerk";

/** Only the signed-in side of the site loads Clerk; the home page and clients' shops stay light. */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  if (!CLERK) return children;
  return <ClerkProvider signInUrl="/login" signUpUrl="/signup" afterSignOutUrl="/login" appearance={clerkLook}>{children}</ClerkProvider>;
}
