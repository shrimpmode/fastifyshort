import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db/client.ts";
import { links } from "../src/db/schema.ts";
import { seedApiKey } from "./helpers/apiKey.ts";
import { resetDb } from "./helpers/resetDb.ts";

const db = createDb(
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/url_shortener",
);
const app = buildApp({ db });

let auth: string;
let ownerId: number;

beforeEach(async () => {
  await resetDb(db);
  const seeded = await seedApiKey(db);
  auth = seeded.authHeader;
  ownerId = seeded.id;
});

afterAll(async () => {
  await app.close();
});

describe("POST /links", () => {
  it("rejects a request with no API key with 401", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/links",
      payload: { url: "https://example.com/some/long/path" },
    });

    expect(response.statusCode).toBe(401);
  });

  it("creates a short link for a destination URL and returns a code", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "https://example.com/some/long/path" },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.code).toMatch(/^[0-9A-Za-z]{7}$/);
    expect(body.url).toBe("https://example.com/some/long/path");

    const rows = await db.select().from(links).where(eq(links.code, body.code));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.destinationUrl).toBe("https://example.com/some/long/path");
    expect(rows[0]?.ownerId).toBe(ownerId);
  });

  it("rejects a malformed URL with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "not a url" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("rejects a non-http(s) URL scheme with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "javascript:alert(1)" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("uses a custom alias as the code when provided", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "https://example.com/branded", alias: "my-brand" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().code).toBe("my-brand");
  });

  it("accepts an optional expiresAt and returns it", async () => {
    const expiresAt = "2026-12-31T00:00:00.000Z";
    const response = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "https://example.com/temp", expiresAt },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().expiresAt).toBe(expiresAt);

    const [row] = await db.select().from(links).where(eq(links.code, response.json().code));
    expect(row?.expiresAt?.toISOString()).toBe(expiresAt);
  });

  it("rejects a custom alias that's already taken with 409", async () => {
    await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "https://example.com/first", alias: "taken" },
    });

    const response = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "https://example.com/second", alias: "taken" },
    });

    expect(response.statusCode).toBe(409);
  });

  it("retries with a new random code when the generated code collides, without surfacing a conflict", async () => {
    await db
      .insert(links)
      .values({ code: "COLLIDE", destinationUrl: "https://existing.example.com", ownerId });

    let calls = 0;
    const scriptedGenerator = () => {
      calls += 1;
      return calls === 1 ? "COLLIDE" : "UNIQUE1";
    };
    const scriptedApp = buildApp({ db, generateCode: scriptedGenerator });

    const response = await scriptedApp.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "https://example.com/retry-me" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().code).toBe("UNIQUE1");
    expect(calls).toBe(2);

    await scriptedApp.close();
  });
});

describe("GET /links", () => {
  it("lists only the caller's own links", async () => {
    const other = await seedApiKey(db, "other key");

    await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "https://example.com/mine" },
    });
    await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: other.authHeader },
      payload: { url: "https://example.com/not-mine" },
    });

    const response = await app.inject({
      method: "GET",
      url: "/links",
      headers: { authorization: auth },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toHaveLength(1);
    expect(body[0].url).toBe("https://example.com/mine");
  });
});

describe("GET /links/:code", () => {
  it("returns the link when owned by the caller", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "https://example.com/detail" },
    });
    const { code } = created.json();

    const response = await app.inject({
      method: "GET",
      url: `/links/${code}`,
      headers: { authorization: auth },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().url).toBe("https://example.com/detail");
  });

  it("returns 404 for a link owned by someone else", async () => {
    const other = await seedApiKey(db, "other key");
    const created = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: other.authHeader },
      payload: { url: "https://example.com/not-mine" },
    });
    const { code } = created.json();

    const response = await app.inject({
      method: "GET",
      url: `/links/${code}`,
      headers: { authorization: auth },
    });

    expect(response.statusCode).toBe(404);
  });
});

describe("DELETE /links/:code", () => {
  it("deletes a link owned by the caller", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: auth },
      payload: { url: "https://example.com/delete-me" },
    });
    const { code } = created.json();

    const response = await app.inject({
      method: "DELETE",
      url: `/links/${code}`,
      headers: { authorization: auth },
    });

    expect(response.statusCode).toBe(204);
    const rows = await db.select().from(links).where(eq(links.code, code));
    expect(rows).toHaveLength(0);
  });

  it("returns 404 and does not delete a link owned by someone else", async () => {
    const other = await seedApiKey(db, "other key");
    const created = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: other.authHeader },
      payload: { url: "https://example.com/not-mine" },
    });
    const { code } = created.json();

    const response = await app.inject({
      method: "DELETE",
      url: `/links/${code}`,
      headers: { authorization: auth },
    });

    expect(response.statusCode).toBe(404);
    const rows = await db.select().from(links).where(eq(links.code, code));
    expect(rows).toHaveLength(1);
  });
});
