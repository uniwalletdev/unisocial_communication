/**
 * Demo data for local exploration. Runs only on an empty database (it never deletes anything).
 * Creates an admin, one demo client on the SANDBOX network, products, published posts,
 * and simulated traffic/sales so the dashboards have something to show.
 *
 *   pnpm db:seed
 */
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { collectMetrics, processPublishJob } from "../src/modules/publishing/processor.js";
import { closeQueues } from "../src/modules/publishing/queue.js";

const ADMIN = { email: "admin@unisocial.local", password: "changeme123", name: "Platform Admin" };
const OWNER = { email: "owner@demo.local", password: "changeme123", name: "Demo Owner" };

async function main() {
  if ((await prisma.user.count()) > 0) {
    console.log("Database already has users – skipping demo seed.");
    return;
  }
  const app = await buildApp({ logger: false });
  const call = async (method: string, url: string, token?: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json();
  };

  const { token } = await call("POST", "/v1/auth/bootstrap", undefined, ADMIN);
  const tenant = await call("POST", "/v1/tenants", token, {
    name: "Demo – Adire Lagos Fashion", industry: "Fashion", country: "NG", currency: "NGN", timezone: "Africa/Lagos",
    plan: "PRO", autopilotLevel: "ASSISTED", whatsappNumber: "2348000000000",
    brand: {
      description: "Hand-dyed adire dresses and two-pieces, made in Lagos.",
      audience: "Young professional women in Lagos and the diaspora", toneOfVoice: "warm, proud, playful",
      hashtags: ["#adirelagos", "#madeinlagos"], bannedWords: ["cheap"], primaryColor: "#1f4e8c",
    },
    owner: OWNER,
  });
  await call("PATCH", `/v1/tenants/${tenant.id}`, token, { status: "ACTIVE" });

  // connect the sandbox network through the real OAuth flow
  const { authorizationUrl } = await call("POST", `/v1/tenants/${tenant.id}/social-accounts/connect`, token, { platform: "SANDBOX" });
  const consent = new URL(authorizationUrl);
  const step = await app.inject({ method: "GET", url: consent.pathname + consent.search });
  const cb = new URL(step.headers.location as string);
  await app.inject({ method: "GET", url: cb.pathname + cb.search });
  const [account] = await call("GET", `/v1/tenants/${tenant.id}/social-accounts`, token);

  const products = [];
  for (const p of [
    { name: "Adire Maxi Dress", priceMinor: 4500000, description: "Hand-dyed indigo adire maxi with puff sleeves." },
    { name: "Two-Piece Kampala Set", priceMinor: 3800000, description: "Relaxed top and wide-leg trousers." },
    { name: "Adire Headwrap", priceMinor: 900000, description: "Matching headwrap, one size." },
  ]) products.push(await call("POST", `/v1/tenants/${tenant.id}/products`, token, p));

  const posts = [
    { title: "Maxi dress launch", caption: "Meet the Adire Maxi – hand-dyed in Lagos, made to turn heads. Tap to order yours.", productId: products[0].id },
    { title: "Behind the dye pit", caption: "Every pattern starts here: indigo, patience and our amazing artisans. Swipe to see the process.", productId: products[0].id },
    { title: "Weekend set", caption: "Owambe on Saturday, brunch on Sunday. The Kampala Set does both.", productId: products[1].id },
    { title: "Headwrap styling", caption: "3 ways to tie your adire headwrap in under a minute.", productId: products[2].id },
  ];
  const jobIds: string[] = [];
  for (const post of posts) {
    const item = await call("POST", `/v1/tenants/${tenant.id}/content`, token, { ...post, hashtags: ["adire", "lagosfashion"] });
    await call("POST", `/v1/tenants/${tenant.id}/content/${item.id}/submit`, token);
    await call("POST", `/v1/tenants/${tenant.id}/content/${item.id}/approve`, token);
    const s = await call("POST", `/v1/tenants/${tenant.id}/content/${item.id}/schedule`, token, { accountIds: [account.id] });
    jobIds.push(s.jobs[0].id);
  }
  for (const id of jobIds) await processPublishJob({ data: { publishJobId: id }, attemptsMade: 0, opts: { attempts: 1 } });
  await collectMetrics();

  // a draft awaiting approval, so the approval queue isn't empty
  const pending = await call("POST", `/v1/tenants/${tenant.id}/content`, token, { title: "Friday flash sale (draft)", caption: "This Friday only: free delivery across Lagos on every adire piece.", productId: products[1].id });
  await call("POST", `/v1/tenants/${tenant.id}/content/${pending.id}/submit`, token);

  // simulated traffic and sales over the last 3 weeks (clearly demo data)
  const links = await prisma.trackedLink.findMany({ where: { tenantId: tenant.id } });
  const rnd = (n: number) => Math.floor(Math.random() * n);
  const daysAgo = (d: number) => new Date(Date.now() - d * 86400e3 - rnd(86400e3));
  for (const link of links) {
    const product = products.find((p) => p.id === link.productId)!;
    const clicks = 40 + rnd(120);
    for (let i = 0; i < clicks; i++) {
      const at = daysAgo(rnd(21));
      await prisma.trackingEvent.create({ data: { tenantId: tenant.id, type: "LINK_CLICK", linkId: link.id, productId: product.id, createdAt: at } });
      if (Math.random() < 0.18) await prisma.trackingEvent.create({ data: { tenantId: tenant.id, type: "WHATSAPP_CLICK", linkId: link.id, productId: product.id, createdAt: at } });
      if (Math.random() < 0.08) {
        const order = await prisma.order.create({
          data: { tenantId: tenant.id, productId: product.id, linkId: link.id, channel: Math.random() < 0.6 ? "WHATSAPP" : "CHECKOUT", status: "PAID", amountMinor: product.priceMinor, currency: "NGN", customerName: "Demo customer", paidAt: at, createdAt: at },
        });
        await prisma.trackingEvent.create({ data: { tenantId: tenant.id, type: "ORDER_PAID", linkId: link.id, productId: product.id, orderId: order.id, valueMinor: order.amountMinor, createdAt: at } });
      }
    }
  }

  await app.close();
  console.log(`
Demo ready (simulated data on the Sandbox network):
  Admin:  ${ADMIN.email} / ${ADMIN.password}
  Client: ${OWNER.email} / ${OWNER.password}
  Store:  /s/${tenant.slug}
Change these passwords before sharing the environment.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeQueues();
    await prisma.$disconnect();
  });
