import { buildApp } from "./app.ts";
import { createDb } from "./db/client.ts";

const db = createDb(
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/url_shortener",
);

const app = buildApp({
  db,
  masterKey: process.env.ADMIN_MASTER_KEY,
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  logger: true,
});

const port = Number(process.env.PORT ?? 3000);

app
  .listen({ host: "0.0.0.0", port })
  .catch((error: unknown) => {
    app.log.error(error);
    process.exit(1);
  });
