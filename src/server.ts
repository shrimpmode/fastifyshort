import { buildApp } from "./app.ts";
import { loadServerConfig } from "./config/env.ts";
import { createDb } from "./db/client.ts";

const config = loadServerConfig();
const db = createDb(config.databaseUrl);

const app = buildApp({
  db,
  masterKey: config.adminMasterKey,
  redisUrl: config.redisUrl,
  logger: true,
});

app
  .listen({ host: "0.0.0.0", port: config.port })
  .catch((error: unknown) => {
    app.log.error(error);
    process.exit(1);
  });
