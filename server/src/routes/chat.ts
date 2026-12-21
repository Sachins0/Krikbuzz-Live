import { Router } from "express";
import { chatPostSchema } from "@krikbuzz/shared";
import { asyncHandler } from "../middleware/errorHandler.js";
import type { AuthenticatedRequest, createAuthMiddleware } from "../middleware/auth.js";
import { RateLimitError, type ChatService } from "../services/chatService.js";

export function createChatRouter(deps: {
  chatService: ChatService;
  auth: ReturnType<typeof createAuthMiddleware>;
}): Router {
  const router = Router();

  router.get(
    "/:id/chat",
    asyncHandler(async (req, res) => {
      const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
      const limit = Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 50;
      const messages = await deps.chatService.listMessages(req.params.id, limit);
      res.status(200).json({ messages });
    }),
  );

  router.post(
    "/:id/chat",
    deps.auth.requireAuth,
    asyncHandler(async (req, res) => {
      const input = chatPostSchema.parse(req.body);
      const user = (req as AuthenticatedRequest).user!;
      try {
        const message = await deps.chatService.postMessage({
          matchId: req.params.id,
          userId: user.sub,
          userName: user.name,
          text: input.text,
        });
        res.status(201).json({ message });
      } catch (err) {
        if (err instanceof RateLimitError) {
          res.setHeader("Retry-After", String(err.retryAfterSeconds));
        }
        throw err;
      }
    }),
  );

  return router;
}
