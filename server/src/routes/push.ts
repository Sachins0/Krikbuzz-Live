import { Router } from "express";
import { pushSubscribeSchema, pushUnsubscribeSchema } from "@krikbuzz/shared";
import { asyncHandler, HttpError } from "../middleware/errorHandler.js";
import type { AuthenticatedRequest, createAuthMiddleware } from "../middleware/auth.js";
import type { PushService } from "../services/pushService.js";

export function createPushRouter(deps: {
  pushService: PushService;
  auth: ReturnType<typeof createAuthMiddleware>;
}): Router {
  const router = Router();

  router.get("/public-key", (_req, res) => {
    const publicKey = deps.pushService.getPublicKey();
    res.status(200).json({
      enabled: deps.pushService.isEnabled(),
      publicKey,
    });
  });

  router.post(
    "/subscribe",
    deps.auth.optionalAuth,
    asyncHandler(async (req, res) => {
      if (!deps.pushService.isEnabled()) {
        throw new HttpError(
          503,
          "Web Push notifications are not configured on this server (missing VAPID keys).",
          "PUSH_NOT_CONFIGURED",
        );
      }
      const input = pushSubscribeSchema.parse(req.body);
      const user = (req as AuthenticatedRequest).user;
      await deps.pushService.saveSubscription({
        userId: user?.sub ?? null,
        matchId: input.matchId,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
      });
      res.status(201).json({ subscribed: true });
    }),
  );

  router.delete(
    "/subscribe",
    asyncHandler(async (req, res) => {
      const input = pushUnsubscribeSchema.parse(req.body);
      await deps.pushService.removeSubscription(input.endpoint);
      res.status(200).json({ subscribed: false });
    }),
  );

  return router;
}
