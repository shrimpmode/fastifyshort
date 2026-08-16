import type { FastifyInstance, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { clickEvents, links } from "../db/schema.ts";
import { enrichClick } from "../lib/clickEnrichment.ts";
import { registerPerIpRateLimit, type RateLimitRule } from "../plugins/rateLimit.ts";

export const CACHE_TTL_SECONDS = 5 * 60;

export function cacheKeyForCode(code: string): string {
  return `link:${code}`;
}

type CachedLink = { id: number; url: string; expiresAt: string | null };

export function registerRedirectRoutes(
  app: FastifyInstance,
  { db, rateLimit }: { db: Db; rateLimit: RateLimitRule },
) {
  app.register(async (instance) => {
    await registerPerIpRateLimit(instance, rateLimit);
    registerRedirectRoutesInner(instance, { db });
  });
}

function registerRedirectRoutesInner(app: FastifyInstance, { db }: { db: Db }) {
  app.get("/:code", async (request, reply) => {
    const { code } = request.params as { code: string };
    const cacheKey = cacheKeyForCode(code);

    const cached = await app.cache.get(cacheKey);
    const entry: CachedLink | null = cached ? JSON.parse(cached) : await loadFromDb(db, code, app, cacheKey);

    if (!entry) {
      reply.code(404).send({ message: "link not found" });
      return;
    }

    if (entry.expiresAt && new Date(entry.expiresAt) <= new Date()) {
      await app.cache.del(cacheKey);
      reply.code(410).send({ message: "link expired" });
      return;
    }

    reply.code(302).header("location", entry.url).send();

    logClickFireAndForget(db, entry.id, request);
  });
}

function logClickFireAndForget(db: Db, linkId: number, request: FastifyRequest) {
  const enrichment = enrichClick(request.headers["user-agent"], request.ip);
  db.insert(clickEvents)
    .values({
      linkId,
      referrer: request.headers.referer ?? null,
      device: enrichment.device,
      browser: enrichment.browser,
      os: enrichment.os,
      country: enrichment.country,
      city: enrichment.city,
    })
    .catch((error: unknown) => {
      request.log.error({ error, linkId }, "failed to record click event");
    });
}

async function loadFromDb(
  db: Db,
  code: string,
  app: FastifyInstance,
  cacheKey: string,
): Promise<CachedLink | null> {
  const [link] = await db.select().from(links).where(eq(links.code, code));
  if (!link) {
    return null;
  }

  const entry: CachedLink = {
    id: link.id,
    url: link.destinationUrl,
    expiresAt: link.expiresAt ? link.expiresAt.toISOString() : null,
  };
  await app.cache.set(cacheKey, JSON.stringify(entry), "EX", CACHE_TTL_SECONDS);
  return entry;
}
