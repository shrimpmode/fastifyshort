import type { FastifyInstance } from "fastify";
import { and, count, eq, gte, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { clickEvents, links } from "../db/schema.ts";
import { registerPerApiKeyRateLimit, type RateLimitRule } from "../plugins/rateLimit.ts";

const RANGE_TO_MS: Record<string, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

function parseRange(range: string | undefined): Date {
  const ms = RANGE_TO_MS[range ?? "7d"] ?? RANGE_TO_MS["7d"]!;
  return new Date(Date.now() - ms);
}

export function registerAnalyticsRoutes(
  app: FastifyInstance,
  { db, rateLimit }: { db: Db; rateLimit: RateLimitRule },
) {
  app.register(async (instance) => {
    await registerPerApiKeyRateLimit(instance, rateLimit);
    registerAnalyticsRoutesInner(instance, { db });
  });
}

function registerAnalyticsRoutesInner(app: FastifyInstance, { db }: { db: Db }) {
  app.get(
    "/links/:code/stats",
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      const { code } = request.params as { code: string };
      const { range } = request.query as { range?: string };
      const since = parseRange(range);

      const [link] = await db
        .select()
        .from(links)
        .where(and(eq(links.code, code), eq(links.ownerId, request.apiKeyId)));

      if (!link) {
        reply.code(404).send({ message: "link not found" });
        return;
      }

      const scope = and(eq(clickEvents.linkId, link.id), gte(clickEvents.createdAt, since));

      const [{ total }] = await db
        .select({ total: count() })
        .from(clickEvents)
        .where(scope);

      const daily = await db
        .select({
          date: sql<string>`to_char(${clickEvents.createdAt}, 'YYYY-MM-DD')`,
          count: count(),
        })
        .from(clickEvents)
        .where(scope)
        .groupBy(sql`1`)
        .orderBy(sql`1`);

      const topReferrers = await db
        .select({ referrer: clickEvents.referrer, count: count() })
        .from(clickEvents)
        .where(and(scope, sql`${clickEvents.referrer} is not null`))
        .groupBy(clickEvents.referrer)
        .orderBy(sql`2 desc`)
        .limit(10);

      const topCountries = await db
        .select({ country: clickEvents.country, count: count() })
        .from(clickEvents)
        .where(and(scope, sql`${clickEvents.country} is not null`))
        .groupBy(clickEvents.country)
        .orderBy(sql`2 desc`)
        .limit(10);

      const devices = await db
        .select({ device: clickEvents.device, count: count() })
        .from(clickEvents)
        .where(scope)
        .groupBy(clickEvents.device)
        .orderBy(sql`2 desc`);

      return {
        totalClicks: total,
        daily,
        topReferrers,
        topCountries,
        devices,
      };
    },
  );
}
