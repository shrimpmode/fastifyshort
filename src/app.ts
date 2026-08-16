import Fastify from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { generateRandomCode, type CodeGenerator } from "./codeGenerator.ts";
import type { Db } from "./db/client.ts";
import { authPlugin } from "./plugins/auth.ts";
import { cachePlugin } from "./plugins/cache.ts";
import { DEFAULT_RATE_LIMITS, type RateLimitConfig } from "./plugins/rateLimit.ts";
import { registerAdminRoutes } from "./routes/admin.ts";
import { registerAnalyticsRoutes } from "./routes/analytics.ts";
import { registerLinkRoutes } from "./routes/links.ts";
import { registerRedirectRoutes } from "./routes/redirect.ts";

export function buildApp({
  db,
  generateCode = generateRandomCode,
  masterKey = process.env.ADMIN_MASTER_KEY,
  redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379",
  rateLimits,
  logger = false,
}: {
  db: Db;
  generateCode?: CodeGenerator;
  masterKey?: string;
  redisUrl?: string;
  rateLimits?: Partial<RateLimitConfig>;
  logger?: boolean;
}) {
  // trustProxy: this app runs behind nginx in Compose, so request.ip must be
  // read from X-Forwarded-For rather than the socket address (nginx's own IP),
  // or per-IP rate limiting on the redirect route would limit nginx, not clients.
  const app = Fastify({ logger, trustProxy: true });
  const limits: RateLimitConfig = { ...DEFAULT_RATE_LIMITS, ...rateLimits };

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.register(authPlugin, { db });
  app.register(cachePlugin, { redisUrl });
  registerLinkRoutes(app, { db, generateCode, rateLimit: limits.management });
  registerAdminRoutes(app, { db, masterKey });
  registerAnalyticsRoutes(app, { db, rateLimit: limits.analytics });
  registerRedirectRoutes(app, { db, rateLimit: limits.redirect });

  return app;
}
