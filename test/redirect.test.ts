import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db/client.ts";
import { seedApiKey } from "./helpers/apiKey.ts";
import { resetDb } from "./helpers/resetDb.ts";
import { cacheKeyForCode } from "../src/routes/redirect.ts";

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

describe("GET /:code", () => {
  it("redirects to the destination URL with 302", async () => {
    const { code } = await createLink({ url: "https://example.com/target" });

    const response = await app.inject({ method: "GET", url: `/${code}` });

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe("https://example.com/target");
  });

  it("returns 404 for an unknown code", async () => {
    const response = await app.inject({ method: "GET", url: "/nonexistent" });

    expect(response.statusCode).toBe(404);
  });

  it("returns 410 for an expired link", async () => {
    const { code } = await createLink({
      url: "https://example.com/expired",
      expiresAt: "2020-01-01T00:00:00.000Z",
    });

    const response = await app.inject({ method: "GET", url: `/${code}` });

    expect(response.statusCode).toBe(410);
  });

  it("populates the cache on a miss", async () => {
    const { code } = await createLink({ url: "https://example.com/cache-me" });

    expect(await app.cache.get(cacheKeyForCode(code))).toBeNull();
    await app.inject({ method: "GET", url: `/${code}` });
    expect(await app.cache.get(cacheKeyForCode(code))).not.toBeNull();
  });

  it("serves a redirect from the cache on a subsequent request", async () => {
    const { code } = await createLink({ url: "https://example.com/cached" });

    await app.inject({ method: "GET", url: `/${code}` });
    const response = await app.inject({ method: "GET", url: `/${code}` });

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe("https://example.com/cached");
  });

  it("invalidates the cache when the link is deleted, so a warmed cache doesn't serve a stale redirect", async () => {
    const { code } = await createLink({ url: "https://example.com/soon-deleted" });

    await app.inject({ method: "GET", url: `/${code}` });
    expect(await app.cache.get(cacheKeyForCode(code))).not.toBeNull();

    await app.inject({ method: "DELETE", url: `/links/${code}`, headers: { authorization: auth } });

    const response = await app.inject({ method: "GET", url: `/${code}` });
    expect(response.statusCode).toBe(404);
  });
});
