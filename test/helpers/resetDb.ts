import { sql } from "drizzle-orm";
import type { Db } from "../../src/db/client.ts";

export async function resetDb(db: Db) {
  // TRUNCATE ... CASCADE instead of ordered per-table DELETEs: click events are
  // written fire-and-forget by the redirect route, so a write from the previous
  // test can still be in flight when this runs. CASCADE absorbs that race
  // instead of racing a FK violation on an ordered delete.
  await db.execute(sql`TRUNCATE TABLE click_events, links, api_keys RESTART IDENTITY CASCADE`);
}
