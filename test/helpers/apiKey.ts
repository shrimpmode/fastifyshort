import { generateApiKey, hashApiKey } from "../../src/lib/apiKeys.ts";
import type { Db } from "../../src/db/client.ts";
import { apiKeys } from "../../src/db/schema.ts";

export async function seedApiKey(db: Db, label = "test key") {
  const key = generateApiKey();
  const [row] = await db
    .insert(apiKeys)
    .values({ keyHash: hashApiKey(key), label })
    .returning();

  return { id: row!.id, key, authHeader: `Bearer ${key}` };
}
