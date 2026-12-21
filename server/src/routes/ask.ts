import { Router } from "express";
import { askSchema } from "@krikbuzz/shared";
import { asyncHandler } from "../middleware/errorHandler.js";
import type { AuthenticatedRequest, createAuthMiddleware } from "../middleware/auth.js";
import type { SlidingWindowLimiter } from "../middleware/rateLimit.js";
import type { MatchService } from "../services/matchService.js";
import type { LLMProvider } from "../ai/provider.js";
import { askTheMatch } from "../ai/ask.js";

export function createAskRouter(deps: {
  matchService: MatchService;
  llm: LLMProvider;
  limiter: SlidingWindowLimiter;
  auth: ReturnType<typeof createAuthMiddleware>;
}): Router {
  const router = Router();

  router.post(
    "/:id/ask",
    deps.auth.optionalAuth,
    asyncHandler(async (req, res) => {
      const input = askSchema.parse(req.body);
      const user = (req as AuthenticatedRequest).user;
      const rlKey = user ? `ask:u:${user.sub}` : `ask:ip:${req.ip ?? "anon"}`;
      const rl = await deps.limiter.check(rlKey);
      if (!rl.allowed) {
        res.setHeader("Retry-After", String(rl.retryAfterSeconds));
        res.status(429).json({
          error: `Too many questions. Please wait ${rl.retryAfterSeconds}s and try again.`,
          code: "RATE_LIMITED",
        });
        return;
      }

      const snapshot = await deps.matchService.buildStatsSnapshotForMatch(req.params.id);
      const result = await askTheMatch(input.question, snapshot, deps.llm);
      res.status(200).json(result);
    }),
  );

  return router;
}
