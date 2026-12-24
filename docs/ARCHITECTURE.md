# Architecture & go-live notes

## Shape

```
 Browser (back office, storefront)
        │  HTTPS / JSON
        ▼
 ┌──────────────┐  enqueue (delayed)  ┌─────────┐   ┌──────────────────────┐
 │  API (Fastify)│ ─────────────────▶ │  Redis  │ ◀─│ Worker (BullMQ)      │
 │  auth, tenants│                    │ (queues)│   │  publish, metrics,   │
 │  content, AI  │                    └─────────┘   │  autopilot           │
 │  store, report│                                  └──────────┬───────────┘
 └──────┬───────┘                                              │
        │ Prisma                                               │ platform APIs
        ▼                                                      ▼
   PostgreSQL  ◀───────────────────────────────── Meta · TikTok · YouTube · LinkedIn · X
```

- **Multi-tenant:** every client-owned row carries `tenantId`; `tenantContext()` checks access on every route.
  Platform `ADMIN` acts as owner and `STAFF` as manager on all clients; client users need a membership
  (`OWNER`, `MANAGER`, `APPROVER`, `VIEWER`).
- **Plans → modules:** `lib/plans.ts` maps plans to the modules a client may switch on; routes declare the module they need.
- **Secrets:** social tokens and payment keys are AES-256-GCM encrypted at rest (`ENCRYPTION_KEY`) and never returned by the API.
- **Audit log:** connects, approvals, publishes, payments and settings changes are recorded per client.

## Scheduling (no external cron service needed)

Scheduling is built in. When content is scheduled, a **delayed BullMQ job** is stored in Redis for the exact
publish time, and the worker picks it up then. Failed posts retry with exponential backoff (5 attempts);
permanent errors (bad media, revoked access) fail at once with a readable reason, and expired connections are
flagged for the client to reconnect.

The worker also registers recurring jobs itself:
- hourly: pull post metrics from each platform
- every 6 hours: autopilot tops up clients on `AUTOPILOT` with fresh, on-brand posts

External "URL pinger" cron services (cron-job.org etc.) aren't needed. They only help on serverless-only
hosting where no process runs continuously, which this design avoids.

## Attribution: "which post made money"

1. Scheduling a post that promotes a product creates a **tracked link** per platform (`/l/{code}`).
2. The link redirects to the storefront with `?ref={code}`; views, WhatsApp clicks and checkouts carry the ref.
3. WhatsApp messages are pre-filled with `Ref: {code}`; when the team records the sale with that code, it's credited.
4. Online payments (on the merchant's own account) are confirmed by provider verification and the Paystack
   webhook, then logged as `ORDER_PAID` events with their value.

Instagram and TikTok captions can't hold clickable links, so they get "link in bio". Put the store link
(or a custom tracked link from *Store & sales*) in the bio.

## Going live with real platforms

Each platform needs a developer app, and most need an **app review** before you can post for other people's
accounts. Start these early; they take the longest.

| Platform | App / product | Env vars | Notes |
|---|---|---|---|
| Facebook + Instagram | Meta app with Facebook Login for Business | `META_APP_ID`, `META_APP_SECRET` | Review for `pages_manage_posts`, `instagram_content_publish`; Instagram must be a Business/Creator account linked to a Page |
| TikTok | Login Kit + Content Posting API | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Unaudited apps post as private only; verify the media domain for `PULL_FROM_URL` |
| YouTube | Google Cloud OAuth client, YouTube Data API v3 | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Upload quota is limited by default; request more when needed |
| LinkedIn | Sign In with LinkedIn + Share on LinkedIn | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | Text/link posts today; company pages need Community Management API |
| X | OAuth 2.0 app | `X_CLIENT_ID`, `X_CLIENT_SECRET` | Posting needs a paid API tier |

Redirect URI for every app: `{API_PUBLIC_URL}/v1/oauth/{platform}/callback`, e.g. `https://api.example.com/v1/oauth/instagram/callback`.

The platform adapters in `apps/api/src/modules/social/providers/` follow each platform's published API,
but only the Sandbox adapter has been exercised end to end. Test each real adapter with a developer account
before onboarding clients on it.

## Deploying

- **Postgres:** any managed Postgres 16 (Neon, Supabase, RDS…). Run `pnpm --filter @unisocial/api db:deploy` on release.
- **Redis:** managed Redis (Upstash, Redis Cloud…). Must be persistent: it holds scheduled posts.
- **API:** `pnpm --filter @unisocial/api build && node apps/api/dist/server.js`
- **Worker:** same build, `node apps/api/dist/worker.js`. Must run continuously; add more instances to scale.
- **Web:** `pnpm --filter @unisocial/web build && pnpm --filter @unisocial/web start` (or Vercel), with `NEXT_PUBLIC_API_URL` set.
- Set `NODE_ENV=production`, strong `JWT_SECRET` / `ENCRYPTION_KEY`, `CORS_ORIGINS`, and the public URLs.
  **The API and the worker need the same variables** – a service missing any of them stops at start-up and logs which ones.
- `CORS_ORIGINS` takes a comma-separated list and wildcards, e.g. `https://app.example.com,https://*.vercel.app`
  so Vercel preview deployments can reach the API.
- `NEXT_PUBLIC_API_URL` is baked into the web build: after setting or changing it on Vercel, redeploy.
  The Sandbox network is off in production unless `ENABLE_SANDBOX_PLATFORM=true`.

## Signing in

- **Customers: Clerk.** On when `CLERK_SECRET_KEY` (API) and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (web, baked in at build) are set.
  Set both together: with only one, customers can't sign in. Without either, the built-in email and password login is used.
  People are matched to existing accounts by their confirmed email. A Clerk sign-in never gets platform-team access.
  A production Clerk app needs a domain we own (not vercel.app); add that address to `CORS_ORIGINS`.
- **Back office: `/backoffice`.** `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters) on the API. Changing either signs old sessions out.
  Sessions last 12 hours. Other team members keep their own passwords.

## Self-service sign-up and subscriptions

- `SIGNUP_MODE`: `invite` (default), `open` or `closed`. `open` needs Clerk (which confirms emails), or both our own email and
  Stripe; without either it stays invite-only. Anyone who joins without an invite is on the free limits until they pay, even before
  Stripe is set up. Invited people have no limits while Stripe isn't set up.
- **Email (Resend):** `RESEND_API_KEY`, `EMAIL_FROM` (on a verified domain). Used for sign-up confirmation, password resets and trial reminders.
- **Stripe (UniSocial's own account):** `STRIPE_BILLING_SECRET_KEY`, `STRIPE_BILLING_WEBHOOK_SECRET`.
  Webhook `{API_PUBLIC_URL}/v1/webhooks/billing`, events `customer.subscription.created`, `.updated`, `.deleted`, `.trial_will_end`.
  Also save the customer portal settings once in Stripe, or "Update card or see invoices" won't open.
- Plans, prices and limits live in `apps/api/src/lib/plans.ts`. No products need creating in Stripe.
- `Tenant.billingStatus` is null for clients the team looks after; they never see billing and have no AI limits.
- Free AI use is capped per business, and for all non-paying users together by `AI_FREE_DAILY_TOTAL`.
- Company details on the public pages are in `apps/web/src/lib/company.ts`.

## Next steps worth building

- Media library with uploads to S3/R2 (today posts take media URLs)
- Image/video upload for LinkedIn and X posts
- WhatsApp Business (Cloud API) inbox, so chats and orders are captured automatically

## Connecting accounts (what customers see and what we set up once)

Customers never see keys, IDs or webhooks. The platform owner sets these up once, in Railway on the API and worker:

- **Facebook & Instagram:** `META_APP_ID`, `META_APP_SECRET`, and `META_LOGIN_CONFIG_ID` if the app uses Facebook Login for Business.
  One approval connects each Page and its linked Instagram account. With `META_WEBHOOK_VERIFY_TOKEN` set, Instagram messages are connected too.
  Return address: `{API_PUBLIC_URL}/v1/oauth/facebook/callback`.
- **WhatsApp assistant:** the same app plus `META_WHATSAPP_CONFIG_ID` (an Embedded Signup configuration; ask for a token that doesn't expire).
  Meta must approve us as a Tech Provider. Allow the website's domain in the app, and subscribe the webhook to `messages` and `smb_message_echoes`.
  The second one tells us when the owner replies from the WhatsApp Business app, so the assistant goes quiet.
- **TikTok, YouTube, LinkedIn, X:** `{NAME}_CLIENT_ID` / `_CLIENT_SECRET` (TikTok uses `TIKTOK_CLIENT_KEY`). Return address `{API_PUBLIC_URL}/v1/oauth/{name}/callback`.

A network shows as "Opening soon" until its keys are set. Without any of them, customers can still take orders on their own WhatsApp number
(the shop page writes the order out) and share posts from their phone's own share menu.

Photos are shrunk to JPEG in the browser and kept in Postgres (`MediaFile`), served at `/media/{id}.jpg`. Limits: 60 on free, 1,000 on a plan.
