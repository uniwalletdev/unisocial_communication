import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { config } from "../../config.js";
import { AppError, badRequest, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { tenantContext } from "../../plugins/auth.js";
import { hasAccess } from "../billing/access.js";

const MAX_BYTES = 3 * 1024 * 1024;
const LIMIT = { free: 60, paid: 1000 };

/** Photos from people's phones. The browser shrinks them to a JPEG first, which every network accepts. */
export const mediaRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addContentTypeParser("image/jpeg", { parseAs: "buffer", bodyLimit: MAX_BYTES }, (_req, body, done) => done(null, body));

  app.post("/v1/tenants/:tenantId/media", {
    preHandler: app.authenticate, bodyLimit: MAX_BYTES,
    config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    schema: { params: z.object({ tenantId: z.string() }) },
  }, async (req) => {
    const ctx = await tenantContext(req, req.params.tenantId, { minRole: "MANAGER" });
    const data = req.body as unknown;
    if (!Buffer.isBuffer(data) || data.length < 100 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw badRequest("That isn't a photo we can use");
    const limit = hasAccess(ctx.tenant) ? LIMIT.paid : LIMIT.free;
    if ((await prisma.mediaFile.count({ where: { tenantId: ctx.tenant.id } })) >= limit) {
      throw new AppError(402, "photo_limit", `You've reached ${limit} photos.${limit === LIMIT.free ? " Choose a plan to add more." : ""}`);
    }
    const file = await prisma.mediaFile.create({ data: { tenantId: ctx.tenant.id, size: data.length, data: new Uint8Array(data) }, select: { id: true } });
    return { url: `${config.API_PUBLIC_URL}/media/${file.id}.jpg` };
  });

  app.get("/media/:file", { schema: { params: z.object({ file: z.string().regex(/^[a-z0-9]{10,40}\.jpg$/) }) } }, async (req, reply) => {
    const file = await prisma.mediaFile.findUnique({ where: { id: req.params.file.slice(0, -4) } });
    if (!file) throw notFound("Photo");
    return reply.type("image/jpeg").header("Cache-Control", "public, max-age=31536000, immutable")
      .header("Cross-Origin-Resource-Policy", "cross-origin").header("Access-Control-Allow-Origin", "*").send(Buffer.from(file.data));
  });
};
