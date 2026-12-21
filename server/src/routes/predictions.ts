import { Router } from "express";
import { predictionSchema } from "@krikbuzz/shared";
import type { DbPool } from "../db/pool.js";
import { asyncHandler } from "../middleware/errorHandler.js";
import type { AuthenticatedRequest, createAuthMiddleware } from "../middleware/auth.js";
import {
  getLeaderboard,
  getUserPredictions,
  placePrediction,
} from "../services/predictionService.js";

export function createPredictionsRouter(deps: {
  pool: DbPool;
  auth: ReturnType<typeof createAuthMiddleware>;
}): Router {
  const router = Router();

  router.post(
    "/:id/predictions",
    deps.auth.requireAuth,
    asyncHandler(async (req, res) => {
      const input = predictionSchema.parse(req.body);
      const user = (req as AuthenticatedRequest).user!;
      const prediction = await placePrediction(deps.pool, {
        matchId: req.params.id,
        userId: user.sub,
        innings: input.innings as 1 | 2,
        over: input.over,
        bucket: input.bucket,
      });
      res.status(201).json({ prediction });
    }),
  );

  router.get(
    "/:id/predictions/me",
    deps.auth.requireAuth,
    asyncHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).user!;
      const predictions = await getUserPredictions(deps.pool, req.params.id, user.sub);
      res.status(200).json({ predictions });
    }),
  );

  router.get(
    "/:id/leaderboard",
    asyncHandler(async (req, res) => {
      const leaderboard = await getLeaderboard(deps.pool, req.params.id);
      res.status(200).json({ leaderboard });
    }),
  );

  return router;
}
