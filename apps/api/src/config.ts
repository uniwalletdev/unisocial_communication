import "dotenv/config";
import { z } from "zod";

const bool = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");

/** Accept "api.example.com" or "https://api.example.com/" – store as "https://api.example.com". */
export const PublicUrl = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((v) => (/^https?:\/\//i.test(v.trim()) ? v.trim() : `https://${v.trim()}`).replace(/\/+$/, ""))
    .pipe(z.url());

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  API_PUBLIC_URL: PublicUrl("http://localhost:4000"),
  WEB_PUBLIC_URL: PublicUrl("http://localhost:3000"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  JWT_SECRET: z.string().min(16),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, "ENCRYPTION_KEY must be 32 bytes hex"),
  /** Main AI. When unset, Claude is used on its own. */
  DEEPSEEK_API_KEY: z.string().trim().optional(),
  DEEPSEEK_MODEL: z.string().default("deepseek-flash"),
  /** Backup AI (or the only one, when DeepSeek isn't set). */
  ANTHROPIC_API_KEY: z.string().trim().optional(),
  AI_MODEL: z.string().default("claude-opus-5-5"),
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  /** Instagram-Login apps sign Instagram webhooks with their own "Instagram app secret". */
  INSTAGRAM_APP_SECRET: z.string().optional(),
  /** Any long random string; typed into Meta's webhook setup so Meta can prove it's talking to us. */
  META_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  META_GRAPH_VERSION: z.string().default("v21.0"),
  /** Facebook Login for Business configuration. Without it, the permissions are asked for one by one. */
  META_LOGIN_CONFIG_ID: z.string().trim().optional(),
  /** WhatsApp Embedded Signup configuration: lets customers connect WhatsApp in a pop-up. */
  META_WHATSAPP_CONFIG_ID: z.string().trim().optional(),
  TIKTOK_CLIENT_KEY: z.string().optional(),
  TIKTOK_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  LINKEDIN_CLIENT_ID: z.string().optional(),
  LINKEDIN_CLIENT_SECRET: z.string().optional(),
  X_CLIENT_ID: z.string().optional(),
  X_CLIENT_SECRET: z.string().optional(),
  ENABLE_SANDBOX_PLATFORM: bool,
  /** closed = staff add clients; invite = people need an invite link; open = anyone (needs Clerk, or email and Stripe). */
  SIGNUP_MODE: z.enum(["closed", "invite", "open"]).default("invite"),
  /** Clerk: customer sign-in and sign-up. Without it, customers use the built-in email and password login. */
  CLERK_SECRET_KEY: z.string().trim().optional(),
  /** Optional public key (PEM), to check sign-ins without asking Clerk. */
  CLERK_JWT_KEY: z.string().trim().optional(),
  /** The owner's back office login. Separate from customer sign-in. */
  ADMIN_EMAIL: z.string().trim().optional(),
  ADMIN_PASSWORD: z.string().trim().optional(),
  /** Email (Resend) for confirming sign-ups, password resets and trial reminders. */
  RESEND_API_KEY: z.string().trim().optional(),
  EMAIL_FROM: z.string().trim().optional(),
  /** UniSocial's own Stripe account, for subscriptions. Separate from the keys clients add for their shops. */
  STRIPE_BILLING_SECRET_KEY: z.string().trim().optional(),
  STRIPE_BILLING_WEBHOOK_SECRET: z.string().trim().optional(),
  /** Most AI posts per day for everyone who isn't paying yet, added together. Caps what free users can cost. */
  AI_FREE_DAILY_TOTAL: z.coerce.number().int().min(0).default(200),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error(
    "\nInvalid environment configuration – the service can't start.\n" +
      "Set these variables on EVERY service that runs this code (API and worker):\n\n" +
      z.prettifyError(parsed.error) + "\n",
  );
  process.exit(1);
}

export const config = parsed.data;
export type Config = typeof config;

export const sandboxEnabled =
  config.ENABLE_SANDBOX_PLATFORM || config.NODE_ENV !== "production";
