import { Router } from "express";
import { simulateSchema, sinceQuerySchema } from "@krikbuzz/shared";
import { asyncHandler, HttpError } from "../middleware/errorHandler.js";
import type { MatchService } from "../services/matchService.js";
import type { BallSimulator } from "../services/simulator.js";
import type { createAuthMiddleware } from "../middleware/auth.js";

export function createMatchesRouter(deps: {
  matchService: MatchService;
  simulator: BallSimulator;
  auth: ReturnType<typeof createAuthMiddleware>;
}): Router {
  const router = Router();

  router.get(
    "/",
    asyncHandler(async (_req, res) => {
      const matches = await deps.matchService.listMatches();
      res.status(200).json({ matches });
    }),
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      const match = await deps.matchService.getMatchDetail(req.params.id);
      res.status(200).json({ match, simulatorRunning: deps.simulator.isRunning() });
    }),
  );

  router.get(
    "/:id/balls",
    asyncHandler(async (req, res) => {
      const sinceRaw = typeof req.query.since === "string" ? req.query.since : undefined;
      const since = sinceQuerySchema.parse(sinceRaw);
      const balls = await deps.matchService.getBallsSince(req.params.id, since);
      res.status(200).json({ balls });
    }),
  );

  router.get(
    "/:id/summaries",
    asyncHandler(async (req, res) => {
      const summaries = await deps.matchService.getMatchSummaries(req.params.id);
      res.status(200).json({ summaries });
    }),
  );

  // Admin-only simulation endpoint (C-12)
  router.post(
    "/:id/simulate",
    deps.auth.requireAuth,
    deps.auth.requireRole("admin"),
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      const exists = await deps.matchService.matchExists(matchId);
      if (!exists) {
        throw new HttpError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
      }

      const body = simulateSchema.parse(req.body ?? {});

      if (body.action === "start") {
        deps.simulator.start();
        const match = await deps.matchService.getMatchDetail(matchId);
        res.status(200).json({ balls: [], match, simulatorRunning: true });
        return;
      }

      if (body.action === "stop") {
        deps.simulator.stop();
        const match = await deps.matchService.getMatchDetail(matchId);
        res.status(200).json({ balls: [], match, simulatorRunning: false });
        return;
      }

      const { balls, match } = await deps.simulator.step(body.count, body.outcome, matchId);
      res.status(200).json({
        balls,
        match,
        simulatorRunning: deps.simulator.isRunning(),
      });
    }),
  );

  return router;
}
