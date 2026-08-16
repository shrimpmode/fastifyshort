import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";

export type RateLimitRule = { max: number; timeWindow: string | number };

export type RateLimitConfig = {
  redirect: RateLimitRule;
  management: RateLimitRule;
  analytics: RateLimitRule;
};

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  redirect: { max: 100, timeWindow: "1 minute" },
  management: { max: 20, timeWindow: "1 minute" },
  analytics: { max: 60, timeWindow: "1 minute" },
};

function byApiKey(request: FastifyRequest): string {
  return request.headers.authorization ?? request.ip;
}

export async function registerPerIpRateLimit(app: FastifyInstance, rule: RateLimitRule) {
  await app.register(rateLimit, {
    redis: app.cache,
    max: rule.max,
    timeWindow: rule.timeWindow,
  });
}

export async function registerPerApiKeyRateLimit(app: FastifyInstance, rule: RateLimitRule) {
  await app.register(rateLimit, {
    redis: app.cache,
    max: rule.max,
    timeWindow: rule.timeWindow,
    keyGenerator: byApiKey,
  });
}
