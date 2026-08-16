import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Integration tests share one real Postgres/Valkey instance and use
    // table-wide deletes for isolation between tests, so test files can't
    // run concurrently against each other without racing.
    fileParallelism: false,
  },
});
