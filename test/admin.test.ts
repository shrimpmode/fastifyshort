import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db/client.ts";
import { apiKeys } from "../src/db/schema.ts";
import { resetDb } from "./helpers/resetDb.ts";

const db = createDb(
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/url_shortener",
);
const app = buildApp({ db, masterKey: "test-master-key" });

beforeEach(async () => {
  await resetDb(db);
});

afterAll(async () => {
  await app.close();
});

describe("POST /api-keys", () => {
  it("rejects a request without the master key with 401", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api-keys",
      payload: { label: "my client" },
    });

    expect(response.statusCode).toBe(401);
  });

  it("rejects a request with the wrong master key with 401", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api-keys",
      headers: { "x-admin-key": "wrong" },
      payload: { label: "my client" },
    });

    expect(response.statusCode).toBe(401);
  });

  it("issues a new API key when the master key is correct", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api-keys",
      headers: { "x-admin-key": "test-master-key" },
      payload: { label: "my client" },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(typeof body.key).toBe("string");
    expect(body.key.length).toBeGreaterThan(20);
    expect(body.label).toBe("my client");

    const rows = await db.select().from(apiKeys);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.label).toBe("my client");
  });
});
