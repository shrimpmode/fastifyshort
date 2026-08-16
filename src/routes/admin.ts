import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { apiKeys } from "../db/schema.ts";
import { generateApiKey, hashApiKey } from "../lib/apiKeys.ts";

export function registerAdminRoutes(
  app: FastifyInstance,
  { db, masterKey }: { db: Db; masterKey: string | undefined },
) {
  app.withTypeProvider<ZodTypeProvider>().post(
    "/api-keys",
    {
      schema: {
        body: z.object({ label: z.string().min(1).optional() }),
      },
    },
    async (request, reply) => {
      const provided = request.headers["x-admin-key"];

      if (!masterKey || provided !== masterKey) {
        reply.code(401).send({ message: "invalid or missing master key" });
        return;
      }

      const key = generateApiKey();
      const [row] = await db
        .insert(apiKeys)
        .values({ keyHash: hashApiKey(key), label: request.body.label })
        .returning();

      reply.code(201).send({ id: row!.id, key, label: row!.label });
    },
  );
}
