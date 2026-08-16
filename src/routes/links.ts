import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { CodeGenerator } from "../codeGenerator.ts";
import type { Db } from "../db/client.ts";
import { links } from "../db/schema.ts";
import { registerPerApiKeyRateLimit, type RateLimitRule } from "../plugins/rateLimit.ts";
import { cacheKeyForCode } from "./redirect.ts";

function isUniqueViolation(error: unknown): boolean {
  const pgErrorCode = (error as { code?: string; cause?: { code?: string } } | undefined)
    ?.cause?.code ?? (error as { code?: string } | undefined)?.code;
  return pgErrorCode === "23505";
}

const MAX_RANDOM_CODE_ATTEMPTS = 5;

type NewLinkInput = { code: string; url: string; ownerId: number; expiresAt?: Date };

async function insertLink(db: Db, input: NewLinkInput) {
  const [link] = await db
    .insert(links)
    .values({
      code: input.code,
      destinationUrl: input.url,
      ownerId: input.ownerId,
      expiresAt: input.expiresAt,
    })
    .returning();
  return link!;
}

async function createLinkWithAlias(db: Db, alias: string, input: Omit<NewLinkInput, "code">) {
  try {
    return { link: await insertLink(db, { ...input, code: alias }) };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { conflict: true as const };
    }
    throw error;
  }
}

async function createLinkWithGeneratedCode(
  db: Db,
  generateCode: CodeGenerator,
  input: Omit<NewLinkInput, "code">,
) {
  for (let attempt = 1; attempt <= MAX_RANDOM_CODE_ATTEMPTS; attempt++) {
    try {
      return await insertLink(db, { ...input, code: generateCode() });
    } catch (error) {
      if (isUniqueViolation(error) && attempt < MAX_RANDOM_CODE_ATTEMPTS) {
        continue;
      }
      throw error;
    }
  }
  throw new Error("unreachable");
}

function serializeLink(link: { code: string; destinationUrl: string; expiresAt: Date | null }) {
  return {
    code: link.code,
    url: link.destinationUrl,
    expiresAt: link.expiresAt ? link.expiresAt.toISOString() : null,
  };
}

export function registerLinkRoutes(
  app: FastifyInstance,
  { db, generateCode, rateLimit }: { db: Db; generateCode: CodeGenerator; rateLimit: RateLimitRule },
) {
  app.register(async (instance) => {
    await registerPerApiKeyRateLimit(instance, rateLimit);
    registerLinkRoutesInner(instance, { db, generateCode });
  });
}

function registerLinkRoutesInner(
  app: FastifyInstance,
  { db, generateCode }: { db: Db; generateCode: CodeGenerator },
) {
  app.withTypeProvider<ZodTypeProvider>().post(
    "/links",
    {
      onRequest: [app.authenticate],
      schema: {
        body: z.object({
          url: z
            .string()
            .url()
            .refine((value) => /^https?:\/\//i.test(value), {
              message: "url must use the http or https scheme",
            }),
          alias: z.string().min(1).optional(),
          expiresAt: z.string().datetime().optional(),
        }),
      },
    },
    async (request, reply) => {
      const { url, alias, expiresAt } = request.body;
      const ownerId = request.apiKeyId;
      const input = { url, ownerId, expiresAt: expiresAt ? new Date(expiresAt) : undefined };

      if (alias) {
        const result = await createLinkWithAlias(db, alias, input);
        if (result.conflict) {
          reply.code(409).send({ message: "alias already taken" });
          return;
        }
        reply.code(201).send(serializeLink(result.link));
        return;
      }

      const link = await createLinkWithGeneratedCode(db, generateCode, input);
      reply.code(201).send(serializeLink(link));
    },
  );

  app.get("/links", { onRequest: [app.authenticate] }, async (request) => {
    const rows = await db.select().from(links).where(eq(links.ownerId, request.apiKeyId));
    return rows.map(serializeLink);
  });

  app.get("/links/:code", { onRequest: [app.authenticate] }, async (request, reply) => {
    const { code } = request.params as { code: string };
    const [link] = await db
      .select()
      .from(links)
      .where(and(eq(links.code, code), eq(links.ownerId, request.apiKeyId)));

    if (!link) {
      reply.code(404).send({ message: "link not found" });
      return;
    }
    return serializeLink(link);
  });

  app.delete("/links/:code", { onRequest: [app.authenticate] }, async (request, reply) => {
    const { code } = request.params as { code: string };
    const deleted = await db
      .delete(links)
      .where(and(eq(links.code, code), eq(links.ownerId, request.apiKeyId)))
      .returning();

    if (deleted.length === 0) {
      reply.code(404).send({ message: "link not found" });
      return;
    }
    await app.cache.del(cacheKeyForCode(code));
    reply.code(204).send();
  });
}
