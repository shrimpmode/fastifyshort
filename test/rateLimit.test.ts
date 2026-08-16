import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db/client.ts";
import { seedApiKey } from "./helpers/apiKey.ts";
import { resetDb } from "./helpers/resetDb.ts";

const db = createDb(
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/url_shortener",
);

describe("rate limiting", () => {
  it("returns 429 once the per-IP redirect limit is exceeded", async () => {
    await resetDb(db);
    const { authHeader } = await seedApiKey(db);
    const app = buildApp({ db, rateLimits: { redirect: { max: 2, timeWindow: "1 minute" } } });
    await app.ready();
    await app.cache.flushall();

    const created = await app.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: authHeader },
      payload: { url: "https://example.com/rate-limited" },
    });
    const { code } = created.json();

    const first = await app.inject({ method: "GET", url: `/${code}` });
    const second = await app.inject({ method: "GET", url: `/${code}` });
    const third = await app.inject({ method: "GET", url: `/${code}` });

    expect(first.statusCode).toBe(302);
    expect(second.statusCode).toBe(302);
    expect(third.statusCode).toBe(429);

    await app.close();
  });

  it("returns 429 once the per-API-key link-creation limit is exceeded", async () => {
    await resetDb(db);
    const { authHeader } = await seedApiKey(db);
    const app = buildApp({ db, rateLimits: { management: { max: 2, timeWindow: "1 minute" } } });
    await app.ready();
    await app.cache.flushall();

    const responses = [];
    for (let i = 0; i < 3; i++) {
      responses.push(
        await app.inject({
          method: "POST",
          url: "/links",
          headers: { authorization: authHeader },
          payload: { url: `https://example.com/rl-${i}` },
        }),
      );
    }

    expect(responses[0]?.statusCode).toBe(201);
    expect(responses[1]?.statusCode).toBe(201);
    expect(responses[2]?.statusCode).toBe(429);

    await app.close();
  });

  it("shares rate-limit state across app instances pointed at the same store", async () => {
    await resetDb(db);
    const { authHeader } = await seedApiKey(db);
    const rateLimits = { redirect: { max: 2, timeWindow: "1 minute" } };
    const appA = buildApp({ db, rateLimits });
    const appB = buildApp({ db, rateLimits });
    await appA.ready();
    await appB.ready();
    await appA.cache.flushall();

    const created = await appA.inject({
      method: "POST",
      url: "/links",
      headers: { authorization: authHeader },
      payload: { url: "https://example.com/shared-limit" },
    });
    const { code } = created.json();

    const first = await appA.inject({ method: "GET", url: `/${code}` });
    const second = await appB.inject({ method: "GET", url: `/${code}` });
    const third = await appA.inject({ method: "GET", url: `/${code}` });

    expect(first.statusCode).toBe(302);
    expect(second.statusCode).toBe(302);
    expect(third.statusCode).toBe(429);

    await appA.close();
    await appB.close();
  });
});
