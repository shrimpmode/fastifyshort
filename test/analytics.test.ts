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

async function createLink() {
  const response = await app.inject({
    method: "POST",
    url: "/links",
    headers: { authorization: auth },
    payload: { url: "https://example.com/analytics-target" },
  });
  return response.json();
}

function daysAgo(n: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d;
}

describe("GET /links/:code/stats", () => {
  it("rejects an unauthenticated request with 401", async () => {
    const { code } = await createLink();
    const response = await app.inject({ method: "GET", url: `/links/${code}/stats` });
    expect(response.statusCode).toBe(401);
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
      url: `/links/${code}/stats`,
      headers: { authorization: auth },
    });
    expect(response.statusCode).toBe(404);
  });

  it("aggregates total clicks, daily time-series, top referrers, top countries, and device breakdown", async () => {
    const { code } = await createLink();
    const [row] = await db.select().from(links);

    await db.insert(clickEvents).values([
      {
        linkId: row!.id,
        referrer: "https://news.ycombinator.com/",
        device: "desktop",
        browser: "Firefox",
        os: "Linux",
        country: "US",
        city: "New York",
        createdAt: daysAgo(0),
      },
      {
        linkId: row!.id,
        referrer: "https://news.ycombinator.com/",
        device: "mobile",
        browser: "Mobile Safari",
        os: "iOS",
        country: "US",
        city: "Boston",
        createdAt: daysAgo(1),
      },
      {
        linkId: row!.id,
        referrer: "https://twitter.com/",
        device: "desktop",
        browser: "Chrome",
        os: "Windows",
        country: "GB",
        city: "London",
        createdAt: daysAgo(2),
      },
      {
        linkId: row!.id,
        referrer: null,
        device: "desktop",
        browser: "Chrome",
        os: "Windows",
        country: "GB",
        city: "London",
        createdAt: daysAgo(40), // outside default range, should be excluded
      },
    ]);

    const response = await app.inject({
      method: "GET",
      url: `/links/${code}/stats?range=7d`,
      headers: { authorization: auth },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();

    expect(body.totalClicks).toBe(3);
    expect(body.daily.reduce((sum: number, d: { count: number }) => sum + d.count, 0)).toBe(3);

    expect(body.topReferrers).toEqual(
      expect.arrayContaining([{ referrer: "https://news.ycombinator.com/", count: 2 }]),
    );
    expect(body.topCountries).toEqual(expect.arrayContaining([{ country: "US", count: 2 }]));
    expect(body.devices).toEqual(expect.arrayContaining([{ device: "desktop", count: 2 }]));
  });
});
