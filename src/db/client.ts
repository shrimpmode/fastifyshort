import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

export type Db = NodePgDatabase<typeof schema>;

export function createDb(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString });
  return drizzle(pool, { schema });
}
