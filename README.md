# UniSocial – social growth back office

One back office where each client (brand) is onboarded once, connects all their social
accounts, and switches on the services they want. The platform then:

| Module | What it does |
|---|---|
| **Publish** | Schedule and post to Facebook, Instagram, TikTok, YouTube, LinkedIn and X from one place, with retries |
| **Create** | AI-written posts, reels scripts and per-platform captions in the brand's voice (DeepSeek, with Claude as backup) |
| **Grow** | Autopilot keeps the calendar full and learns from the best-performing posts |
| **Sell** | Storefront, tracked links, "Chat to order on WhatsApp", checkout on the client's own Paystack / Flutterwave / Stripe |
| **Report** | Posts → clicks → WhatsApp chats → orders → revenue, per platform and per post |

Each client picks how hands-off it is:
**Manual** (client creates, we publish), **Assisted** (we draft, client approves) or **Autopilot** (we plan, create and post within brand rules).

## Stack

- **API + workers:** TypeScript, Fastify 5, Zod, Prisma 7 + PostgreSQL, BullMQ + Redis
- **Back office & storefront:** Next.js 16, React 19, Tailwind 4
- **AI:** DeepSeek (`deepseek-flash`) as the main AI, Anthropic Claude (`claude-opus-5-5`) as automatic backup

```
apps/
  api/   Fastify API, publishing/maintenance worker, Prisma schema, tests
  web/   Next.js back office (/clients...) and public storefront (/s/{slug})
docs/    Architecture & go-live notes
```

## Run it locally

Needs Node 22+, pnpm 10, and Postgres 16 + Redis 7 (`docker compose up -d` starts both).

```bash
pnpm install
```

```bash
cp apps/api/.env.example apps/api/.env   # then set JWT_SECRET and ENCRYPTION_KEY (openssl rand -hex 32)
```

```bash
cp apps/web/.env.example apps/web/.env.local
```

```bash
pnpm db:migrate && pnpm db:seed   # seed adds a demo client with simulated data (empty DB only)
```

Then run each in its own terminal:

```bash
pnpm dev:api
```

```bash
pnpm dev:worker
```

```bash
pnpm dev:web
```

Open http://localhost:3000 and sign in as `admin@unisocial.local` / `changeme123`
(or go to `/setup` on an empty database to create the first admin yourself).

The **Sandbox** network is a simulated platform, so you can try connect → schedule → publish → report
without any real social apps. Put `#fail` or `#flaky` in a caption to see failure handling.

For AI content set `DEEPSEEK_API_KEY` (main) and `ANTHROPIC_API_KEY` (backup) in `apps/api/.env`. With only one key set, that AI is used on its own. The worker needs the same keys.

## Tests

```bash
pnpm --filter @unisocial/api test
```

The end-to-end suite runs the whole journey (onboarding → OAuth connect → AI content → approval →
queue → publish → tracked click → WhatsApp sale → Paystack checkout + webhook → attribution) against real
Postgres and Redis. Each run creates and then drops its own throwaway database.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for design and go-live steps.
