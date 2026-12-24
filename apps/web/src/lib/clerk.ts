/** Customers sign in with Clerk when this key is set at build time. Otherwise the built-in login is used. */
export const CLERK = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

/** Clerk's forms, dressed to sit on our glass cards. */
export const clerkLook = {
  variables: {
    colorPrimary: "#ffb545", colorPrimaryForeground: "#3a1a00", colorBackground: "#3a1c4d", colorForeground: "#ffffff",
    colorMutedForeground: "#dfe9ee", colorInput: "#4b2b60", colorInputForeground: "#ffffff", colorNeutral: "#ffffff", colorDanger: "#ffabc0",
    fontFamily: "var(--font-sans)", borderRadius: "0.8rem",
  },
  elements: { cardBox: { boxShadow: "0 24px 70px rgb(10 0 25 / 0.5)", border: "1px solid rgb(255 255 255 / 0.22)" }, footer: { background: "transparent" } },
};
