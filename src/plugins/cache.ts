import fp from "fastify-plugin";
import { Redis } from "ioredis";
import type { FastifyInstance } from "fastify";

declare module "fastify" {
  interface FastifyInstance {
    cache: Redis;
  }
}

export const cachePlugin = fp(async (app: FastifyInstance, opts: { redisUrl: string }) => {
  const cache = new Redis(opts.redisUrl, { maxRetriesPerRequest: null });

  app.decorate("cache", cache);
  app.addHook("onClose", async () => {
    await cache.quit();
  });
});
