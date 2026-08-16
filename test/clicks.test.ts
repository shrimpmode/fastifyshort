import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db/client.ts";
import { clickEvents, links } from "../src/db/schema.ts";
import { seedApiKey } from "./helpers/apiKey.ts";
import { resetDb } from "./helpers/resetDb.ts";

const db = createDb(
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/url_shortener",
);
const app = buildApp({ db });
await app.ready();

let auth: string;

beforeEach(async () => {
  await resetDb(db);
  const seeded = await seedApiKey(db);
  auth = seeded.authHeader;
  await app.cache.flushall();
});

afterAll(async () => {
  await app.close();
});

async function createLink(payload: Record<string, unknown>) {
  const response = await app.inject({
    method: "POST",
    url: "/links",
    headers: { authorization: auth },
    payload,
  });
  return response.json();
}

async function waitForClickEvents(linkId: number, timeoutMs = 1000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const rows = await db.select().from(clickEvents).where(eq(clickEvents.linkId, linkId));
    if (rows.length > 0) {
      return rows;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`no click events recorded for link ${linkId} within ${timeoutMs}ms`);
}

describe("click logging on redirect", () => {
  it("logs a click event asynchronously after the redirect response", async () => {
    const { code } = await createLink({ url: "https://example.com/tracked" });
    const [linkRow] = await db.select().from(links).where(eq(links.code, code));

    const response = await app.inject({ method: "GET", url: `/${code}` });
    expect(response.statusCode).toBe(302);

    const rows = await waitForClickEvents(linkRow!.id);
    expect(rows).toHaveLength(1);
  });

  it("captures referrer and parsed user-agent fields", async () => {
    const { code } = await createLink({ url: "https://example.com/tracked-ua" });
    const [linkRow] = await db.select().from(links).where(eq(links.code, code));

    await app.inject({
      method: "GET",
      url: `/${code}`,
      headers: {
        referer: "https://news.ycombinator.com/",
        "user-agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      },
    });

    const [row] = await waitForClickEvents(linkRow!.id);
    expect(row?.referrer).toBe("https://news.ycombinator.com/");
    expect(row?.browser).toBe("Mobile Safari");
    expect(row?.os).toBe("iOS");
  });
});
