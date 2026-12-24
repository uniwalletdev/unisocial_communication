import bcrypt from "bcryptjs";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { config } from "../../config.js";
import { audit } from "../../lib/audit.js";
import { clerkEnabled } from "../../lib/clerk.js";
import { AppError, conflict, forbidden } from "../../lib/errors.js";
import { firstInPeriod, forgetPeriod, mailConfigured, sendMail } from "../../lib/mailer.js";
import { createOneTimeLink, peekOneTimeLink, takeOneTimeLink } from "../../lib/one-time-links.js";
import { trustedWebOrigin } from "../../lib/origins.js";
import { TRIAL_DAYS } from "../../lib/plans.js";
import { prisma } from "../../lib/prisma.js";
import { isPlatformStaff } from "../../plugins/auth.js";
import { billingConfigured } from "../billing/stripe.js";
import { createBusinessFor, createSelfServeAccount } from "../tenants/service.js";
import { publicUser } from "./routes.js";

const INVITE_DAYS = 14;
const Email = z.email().max(254).transform((e) => e.toLowerCase());
const Password = z.string().min(8, "Password must be at least 8 characters").max(200);
const Token = z.string().min(20).max(100);
const validZone = (tz: string) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } };

const BusinessName = z.string().trim().min(2).max(120);
const Currency = z.string().regex(/^[A-Z]{3}$/).default("GBP");
const Timezone = z.string().max(60).refine(validZone, "Unknown timezone").default("Europe/London");

interface Pending { businessName: string; name: string; email: string; passwordHash: string; currency: string; timezone: string; invite?: string }

/**
 * Opening to everyone needs confirmed emails and a limit on AI costs. Clerk confirms emails itself, and people who
 * join without an invite stay on the free limits until they pay. The built-in sign-up needs our own email and Stripe.
 */
export function signupMode(): "closed" | "invite" | "open" {
  return config.SIGNUP_MODE === "open" && !clerkEnabled() && !(mailConfigured() && billingConfigured()) ? "invite" : config.SIGNUP_MODE;
}

const badLink = (what: string) => new AppError(400, "link_expired", `This ${what} link has expired or was already used. Please ask for a new one.`);

export const signupRoutes: FastifyPluginAsyncZod = async (app) => {
  if (config.SIGNUP_MODE === "open" && signupMode() !== "open") {
    app.log.warn("SIGNUP_MODE is open, but neither Clerk nor email and Stripe are set up – staying invite-only");
  }
  const session = (user: Parameters<typeof publicUser>[0], tenantId: string) =>
    ({ token: app.jwt.sign({ sub: user.id, role: user.platformRole }), user: publicUser(user), tenantId });

  const createAccount = async (p: Pending) => {
    if (await prisma.user.findUnique({ where: { email: p.email } })) throw conflict("You already have an account. Please sign in.");
    // Checked again here, because the invite may have been used while the email was waiting.
    if (p.invite ? !(await takeOneTimeLink("invite", p.invite)) : signupMode() !== "open") throw badLink("invite");
    const { user, tenant } = await createSelfServeAccount({ ...p, billed: billingConfigured() });
    return session(user, tenant.id);
  };

  app.get("/v1/auth/signup", {
    config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    schema: { querystring: z.object({ invite: Token.optional() }) },
  }, async (req) => ({
    mode: signupMode(),
    allowed: signupMode() === "open" || (signupMode() === "invite" && Boolean(req.query.invite && (await peekOneTimeLink("invite", req.query.invite)))),
  }));

  app.post("/v1/auth/signup", {
    config: { rateLimit: { max: 10, timeWindow: "10 minutes" } },
    schema: {
      body: z.object({
        businessName: BusinessName, name: z.string().trim().min(1).max(120), email: Email, password: Password,
        currency: Currency, timezone: Timezone,
        invite: Token.optional(), acceptTerms: z.literal(true),
      }),
    },
  }, async (req) => {
    if (clerkEnabled()) throw forbidden("Please use the new sign-up page");
    const mode = signupMode();
    const { password, acceptTerms: _ok, ...b } = req.body;
    if (mode === "closed") throw forbidden("New sign-ups are closed at the moment");
    if (b.invite ? !(await peekOneTimeLink("invite", b.invite)) : mode !== "open") {
      throw b.invite ? badLink("invite") : forbidden("UniSocial is invite-only at the moment. Please ask for an invite.");
    }
    const pending: Pending = { ...b, passwordHash: await bcrypt.hash(password, 12) };
    if (!mailConfigured()) return createAccount(pending); // only reachable with an invite

    if (!(await firstInPeriod(`signup-mail:${b.email}`, 60))) return { checkEmail: true };
    const origin = trustedWebOrigin(req.headers.origin);
    // Same reply either way, so the form can't be used to find out who has an account.
    if (await prisma.user.findUnique({ where: { email: b.email } })) {
      await sendMail({
        to: b.email, subject: "You already have a UniSocial account",
        lines: ["Someone tried to create a UniSocial account with this email, but you already have one.", "You can sign in, or reset your password from the sign-in page. If this wasn't you, there's nothing to do."],
        button: { label: "Sign in", url: `${origin}/login` },
      });
    } else {
      const token = await createOneTimeLink("signup", pending, 24 * 3600);
      await sendMail({
        to: b.email, subject: "Confirm your email for UniSocial",
        lines: ["Welcome to UniSocial. Confirm your email to finish creating your account. This link works for 24 hours.", "If you didn't sign up, you can ignore this email."],
        button: { label: "Confirm my email", url: `${origin}/signup/confirm/${token}` },
      });
    }
    return { checkEmail: true };
  });

  app.post("/v1/auth/signup/confirm", {
    config: { rateLimit: { max: 20, timeWindow: "10 minutes" } },
    schema: { body: z.object({ token: Token }) },
  }, async (req) => {
    if (clerkEnabled()) throw forbidden("Please use the new sign-up page");
    const pending = await takeOneTimeLink<Pending>("signup", req.body.token);
    if (!pending) throw badLink("confirmation");
    return createAccount(pending);
  });

  /** After signing up with Clerk: open a business. Clerk proves who they are; the invite rule is still ours. */
  app.post("/v1/auth/business", {
    preHandler: app.authenticate,
    config: { rateLimit: { max: 10, timeWindow: "10 minutes" } },
    schema: { body: z.object({ businessName: BusinessName, industry: z.string().trim().max(80).optional(), currency: Currency, timezone: Timezone, invite: Token.optional(), acceptTerms: z.literal(true) }) },
  }, async (req) => {
    if (!clerkEnabled() || isPlatformStaff(req.user)) throw forbidden("This is for new customers");
    const { invite, acceptTerms: _ok, ...b } = req.body;
    const once = `business:${req.user.sub}`;
    if (!(await firstInPeriod(once, 30))) throw conflict("We're already setting up your business");
    try {
      if (await prisma.membership.findFirst({ where: { userId: req.user.sub, role: "OWNER" } })) throw conflict("You already have a business");
      const mode = signupMode();
      if (mode === "closed") throw forbidden("New sign-ups are closed at the moment");
      if (invite ? !(await takeOneTimeLink("invite", invite)) : mode !== "open") {
        throw invite ? badLink("invite") : forbidden("UniSocial is invite-only at the moment. Please ask for an invite.");
      }
      // Unbilled means no limits, so only people we invited can have that while Stripe isn't set up.
      const tenant = await createBusinessFor(req.user.sub, { ...b, billed: !invite || billingConfigured() });
      return { tenantId: tenant.id };
    } finally {
      await forgetPeriod(once);
    }
  });

  /** Staff make a link that lets one person sign up. */
  app.post("/v1/invites", { preHandler: app.authenticate }, async (req) => {
    if (!isPlatformStaff(req.user)) throw forbidden("Only the platform team can invite people");
    if (signupMode() === "closed") throw forbidden("Sign-ups are closed");
    const token = await createOneTimeLink("invite", { by: req.user.sub }, INVITE_DAYS * 24 * 3600);
    await audit({ action: "invite.create", userId: req.user.sub });
    return { url: `${trustedWebOrigin(req.headers.origin)}/signup?invite=${token}`, expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 3600 * 1000), trialDays: billingConfigured() ? TRIAL_DAYS : null };
  });

  app.post("/v1/auth/forgot", {
    config: { rateLimit: { max: 10, timeWindow: "10 minutes" } },
    schema: { body: z.object({ email: Email }) },
  }, async (req) => {
    if (!mailConfigured()) throw new AppError(503, "email_unavailable", "Password reset by email isn't available yet. Please contact us.");
    const origin = trustedWebOrigin(req.headers.origin);
    // Done after replying, so the time taken doesn't reveal whether the account exists.
    void (async () => {
      const user = await prisma.user.findUnique({ where: { email: req.body.email } });
      if (!user?.passwordHash || (clerkEnabled() && user.platformRole === "NONE") || !(await firstInPeriod(`reset-mail:${user.id}`, 60))) return;
      const token = await createOneTimeLink("reset", { userId: user.id, at: Date.now() }, 3600);
      await sendMail({
        to: user.email, subject: "Reset your UniSocial password",
        lines: ["Use this link to choose a new password. It works for one hour.", "If you didn't ask for this, ignore this email and your password stays the same."],
        button: { label: "Choose a new password", url: `${origin}/reset/${token}` },
      });
    })().catch((e: Error) => req.log.warn(`Password reset email failed: ${e.message}`));
    return { ok: true };
  });

  app.post("/v1/auth/reset", {
    config: { rateLimit: { max: 10, timeWindow: "10 minutes" } },
    schema: { body: z.object({ token: Token, password: Password }) },
  }, async (req) => {
    const link = await takeOneTimeLink<{ userId: string; at: number }>("reset", req.body.token);
    const user = link && (await prisma.user.findUnique({ where: { id: link.userId } }));
    // A reset cancels any older reset links still in the inbox.
    if (!link || !user || (user.passwordChangedAt && user.passwordChangedAt.getTime() >= link.at)) throw badLink("password reset");
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(req.body.password, 12), passwordChangedAt: new Date() } });
    await audit({ action: "auth.password_reset", userId: user.id });
    return { ok: true };
  });
};
