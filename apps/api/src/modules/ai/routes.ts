import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { ContentType, SocialPlatform } from "../../generated/prisma/enums.js";
import { tenantContext } from "../../plugins/auth.js";
import { generateForTenant } from "./service.js";

export const aiRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", app.authenticate);

  /** Generate a content plan in the brand's voice. Items land in the approval queue (or are approved on autopilot). */
  app.post("/v1/tenants/:tenantId/ai/generate", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    schema: {
      params: z.object({ tenantId: z.string() }),
      body: z.object({
        goal: z.string().min(3).max(500).default("Drive traffic and sales"),
        count: z.number().int().min(1).max(14).default(5),
        productIds: z.array(z.string()).optional(),
        platforms: z.array(z.enum(SocialPlatform)).optional(),
        types: z.array(z.enum(ContentType)).optional(),
        notes: z.string().max(2000).optional(),
        campaignId: z.string().optional(),
        autoSchedule: z.boolean().default(false),
      }),
    },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER", module: "CREATE" });
    return generateForTenant(ctx.tenant, ctx.userId, req.body);
  });
};
