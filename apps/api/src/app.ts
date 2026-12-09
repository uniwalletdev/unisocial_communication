import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyError } from "fastify";
import { hasZodFastifySchemaValidationErrors, serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { config } from "./config.js";
import { Prisma } from "./generated/prisma/client.js";
import { AppError } from "./lib/errors.js";
import { prisma } from "./lib/prisma.js";
import { aiRoutes } from "./modules/ai/routes.js";
import { analyticsRoutes } from "./modules/analytics/routes.js";
import { chatRoutes } from "./modules/chat/routes.js";
import { chatWebhooks } from "./modules/chat/webhooks.js";
import { authRoutes } from "./modules/auth/routes.js";
import { commerceRoutes } from "./modules/commerce/routes.js";
import { publicRoutes } from "./modules/commerce/public.js";
import { contentRoutes } from "./modules/content/routes.js";
import { socialRoutes } from "./modules/social/routes.js";
import { tenantRoutes } from "./modules/tenants/routes.js";
import authPlugin from "./plugins/auth.js";

/**
 * CORS_ORIGINS is a comma-separated list. Entries may use a wildcard, e.g.
 * "https://*.vercel.app" to allow Vercel preview deployments. Trailing slashes are ignored.
 */
export function corsOrigins(list: string): (string | RegExp)[] {
  return list
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean)
    .map((o) => (o.includes("*") ? new RegExp(`^${o.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[a-z0-9-]+")}$`, "i") : o));
}

export async function buildApp(opts: { logger?: boolean } = {}) {
  const app = Fastify({
    logger: opts.logger ?? (config.NODE_ENV === "development" ? { transport: undefined, level: "info" } : config.NODE_ENV === "production"),
    trustProxy: true,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: corsOrigins(config.CORS_ORIGINS),
    credentials: true,
    // @fastify/cors v10+ only allows GET,HEAD,POST by default; the portal also edits and deletes.
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });
  await app.register(rateLimit, { max: 300, timeWindow: "1 minute" });
  await app.register(authPlugin);

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({ error: err.code, message: err.message, details: err.details });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.status(400).send({
        error: "validation_error",
        message: "Some fields are invalid",
        details: err.validation.map((v) => ({ path: v.instancePath, message: v.message })),
      });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === "P2002") return reply.status(409).send({ error: "conflict", message: "That already exists" });
      if (err.code === "P2025") return reply.status(404).send({ error: "not_found", message: "Not found" });
    }
    if (err.statusCode && err.statusCode < 500) {
      return reply.status(err.statusCode).send({ error: err.code ?? "error", message: err.message });
    }
    req.log.error({ err }, "Unhandled error");
    return reply.status(500).send({ error: "internal_error", message: "Something went wrong" });
  });

  app.get("/health", async () => {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true };
  });

  await app.register(authRoutes);
  await app.register(tenantRoutes);
  await app.register(socialRoutes);
  await app.register(contentRoutes);
  await app.register(aiRoutes);
  await app.register(commerceRoutes);
  await app.register(analyticsRoutes);
  await app.register(publicRoutes);
  await app.register(chatRoutes);
  await app.register(chatWebhooks);

  return app;
}
