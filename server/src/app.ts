import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import type { AppConfig } from "./config.js";
import type { DbPool } from "./db/pool.js";
import { createAuthMiddleware } from "./middleware/auth.js";
import { errorHandler } from "./middleware/errorHandler.js";
import {
  InMemoryRateLimiter,
  RedisRateLimiter,
  type SlidingWindowLimiter,
} from "./middleware/rateLimit.js";
import type { PubSubBridge } from "./realtime/pubsub.js";
import type { LLMProvider } from "./ai/provider.js";
import { MatchService } from "./services/matchService.js";
import { BallSimulator } from "./services/simulator.js";
import { ChatService } from "./services/chatService.js";
import { PushService } from "./services/pushService.js";
import { createHealthRouter } from "./routes/health.js";
import { createAuthRouter } from "./routes/auth.js";
import { createMatchesRouter } from "./routes/matches.js";
import { createPredictionsRouter } from "./routes/predictions.js";
import { createChatRouter } from "./routes/chat.js";
import { createAskRouter } from "./routes/ask.js";
import { createPushRouter } from "./routes/push.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface AppContext {
  app: Express;
  matchService: MatchService;
  simulator: BallSimulator;
  pushService: PushService;
  chatService: ChatService;
}

export function createApp(deps: {
  config: AppConfig;
  pool: DbPool;
  pubsub: PubSubBridge;
  llm: LLMProvider;
  chatLimiter?: SlidingWindowLimiter;
  askLimiter?: SlidingWindowLimiter;
}): AppContext {
  const { config, pool, pubsub, llm } = deps;
  const app = express();

  app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: false, // Allows Vite/PWA assets & inline theme scripts cleanly
      crossOriginEmbedderPolicy: false,
    }),
  );

  if (config.corsOrigins.length > 0) {
    app.use(
      cors({
        origin: (origin, cb) => {
          if (!origin || config.corsOrigins.includes("*") || config.corsOrigins.includes(origin)) {
            cb(null, true);
            return;
          }
          cb(null, false);
        },
        credentials: true,
      }),
    );
  }

  app.use(express.json({ limit: "256kb" }));

  const auth = createAuthMiddleware(config.JWT_SECRET);
  const pushService = new PushService(pool, config);
  const matchService = new MatchService({
    pool,
    pubsub,
    llm,
    commentaryLlmEnabled: config.COMMENTARY_LLM_ENABLED,
    pushService,
  });
  const simulator = new BallSimulator(matchService, "demo", config.SIMULATOR_INTERVAL_MS);

  const chatLimiter: SlidingWindowLimiter =
    deps.chatLimiter ??
    (pubsub.commandClient
      ? new RedisRateLimiter(pubsub.commandClient, "rl:chat", 5, 10_000)
      : new InMemoryRateLimiter(5, 10_000));

  const askLimiter: SlidingWindowLimiter =
    deps.askLimiter ??
    (pubsub.commandClient
      ? new RedisRateLimiter(pubsub.commandClient, "rl:ask", 20, 60_000)
      : new InMemoryRateLimiter(20, 60_000));

  const chatService = new ChatService(pool, pubsub, llm, chatLimiter);

  // Mount API routes
  app.use("/api", createHealthRouter());
  app.use(
    "/api/auth",
    createAuthRouter({
      pool,
      jwtSecret: config.JWT_SECRET,
      jwtExpiresIn: config.JWT_EXPIRES_IN,
      requireAuth: auth.requireAuth,
    }),
  );
  app.use("/api/matches", createMatchesRouter({ matchService, simulator, auth }));
  app.use("/api/matches", createPredictionsRouter({ pool, auth }));
  app.use("/api/matches", createChatRouter({ chatService, auth }));
  app.use("/api/matches", createAskRouter({ matchService, llm, limiter: askLimiter, auth }));
  app.use("/api/push", createPushRouter({ pushService, auth }));

  // Return JSON 404 for unknown /api/* paths
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found", code: "NOT_FOUND" });
  });

  // Optionally serve built React client on the same origin in production
  const staticCandidates = [
    path.resolve(__dirname, "../../../client/dist"),
    path.resolve(__dirname, "../../client/dist"),
  ];
  const staticDir = staticCandidates.find((d) => fs.existsSync(path.join(d, "index.html")));

  if (staticDir && (config.SERVE_STATIC || config.NODE_ENV === "production")) {
    app.use(
      express.static(staticDir, {
        maxAge: "1h",
        setHeaders: (res, filePath) => {
          // Never aggressively cache the service worker or HTML shell
          if (filePath.endsWith("sw.js") || filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path === "/ws") {
        next();
        return;
      }
      res.sendFile(path.join(staticDir, "index.html"));
    });
  }

  app.use(errorHandler);

  return { app, matchService, simulator, pushService, chatService };
}
