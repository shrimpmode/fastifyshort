import { createDb } from "../../src/db/client.ts";

export function createTestDb() {
  return createDb(
    process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/url_shortener",
  );
}
