import type { Request, Response, NextFunction } from "express";
import type { Role } from "@krikbuzz/shared";
import { verifyAuthToken, type JwtClaims } from "../auth/jwt.js";

export interface AuthenticatedRequest extends Request {
  user?: JwtClaims;
}

function extractBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export function createAuthMiddleware(jwtSecret: string) {
  const requireAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const token = extractBearer(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: "Authentication required. Provide Authorization: Bearer <token>.",
        code: "UNAUTHORIZED",
      });
      return;
    }
    try {
      req.user = verifyAuthToken(token, jwtSecret);
      next();
    } catch {
      res.status(401).json({
        error: "Invalid or expired authentication token.",
        code: "INVALID_TOKEN",
      });
    }
  };

  const optionalAuth = (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const token = extractBearer(req.headers.authorization);
    if (token) {
      try {
        req.user = verifyAuthToken(token, jwtSecret);
      } catch {
        // Ignore invalid optional token
      }
    }
    next();
  };

  const requireRole =
    (...allowed: Role[]) =>
    (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({
          error: "Authentication required.",
          code: "UNAUTHORIZED",
        });
        return;
      }
      if (!allowed.includes(req.user.role)) {
        res.status(403).json({
          error: `Forbidden. Requires role: ${allowed.join(" or ")}.`,
          code: "FORBIDDEN",
        });
        return;
      }
      next();
    };

  return { requireAuth, optionalAuth, requireRole };
}
