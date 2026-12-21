import http from "node:http";
import { getConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { runMigrations } from "./db/migrate.js";
import { seedDatabase } from "./db/seed.js";
import { CompositeLLMProvider } from "./ai/provider.js";
import { createPubSubBridge } from "./realtime/pubsub.js";
import { RealtimeHub } from "./realtime/hub.js";
import { createApp } from "./app.js";

async function main(): Promise<void> {
  const config = getConfig();
  const pool = createPool(config);

  console.log("[startup] Running database migrations...");
  const applied = await runMigrations(pool);
  if (applied.length > 0) {
    console.log(`[startup] Applied migrations: ${applied.join(", ")}`);
  }

  await seedDatabase(pool, config);

  const pubsub = await createPubSubBridge(config.REDIS_URL || undefined);
  const llm = new CompositeLLMProvider(config);

  const { app, matchService, simulator } = createApp({
    config,
    pool,
    pubsub,
    llm,
  });

  const server = http.createServer(app);
  const hub = new RealtimeHub({
    pubsub,
    matchExists: (id) => matchService.matchExists(id),
    getCurrentSeq: (id) => matchService.getCurrentSeq(id),
    getBallsSince: (id, since) => matchService.getBallsSince(id, since),
  });
  hub.attach(server);

  await new Promise<void>((resolve) => {
    server.listen(config.PORT, "0.0.0.0", () => resolve());
  });

  console.log(
    `[startup] Krikbuzz Live listening on port ${config.PORT} | pubsub=${pubsub.mode} | llm=${llm.isConfigured() ? "configured" : "fallback"} | push=${config.pushEnabled ? "enabled" : "disabled"} | sim=${config.SIMULATOR_ENABLED}`,
  );

  if (config.SIMULATOR_ENABLED) {
    simulator.start();
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[shutdown] Received ${signal}, shutting down cleanly...`);
    simulator.stop();
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pubsub.close();
    await pool.end();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[fatal] Failed to start server:", err);
  process.exit(1);
});
