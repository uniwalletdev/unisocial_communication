"use client";
import { SignIn, SignUp } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { auth } from "@/lib/api";
import { Wordmark } from "./Brand";

export const INVITE_KEY = "unisocial.invite";

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="night grid place-items-center px-4 py-10">
      <div className="sky slow" aria-hidden="true"><i /><i /><i /></div>
      <div className="flex w-full flex-col items-center gap-7">
        <Link href="/" aria-label="UniSocial home"><Wordmark className="text-2xl" /></Link>
        {children}
      </div>
    </main>
  );
}

export function ClerkSignIn() {
  // Signing in as a customer replaces a back office session in this browser.
  useEffect(() => auth.clear(), []);
  return <Frame><SignIn routing="hash" signUpUrl="/signup" fallbackRedirectUrl="/clients" /></Frame>;
}

export function ClerkSignUp({ invite }: { invite?: string }) {
  useEffect(() => {
    auth.clear();
    try { if (invite) sessionStorage.setItem(INVITE_KEY, invite); } catch { /* the address still carries it */ }
  }, [invite]);
  const next = `/welcome${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`;
  return <Frame><SignUp routing="hash" signInUrl="/login" forceRedirectUrl={next} signInForceRedirectUrl={next} /></Frame>;
}
