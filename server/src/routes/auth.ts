import { Router } from "express";
import { loginSchema, signupSchema, type UserDTO } from "@krikbuzz/shared";
import type { DbPool } from "../db/pool.js";
import { hashPassword, verifyPassword } from "../auth/crypto.js";
import { signAuthToken } from "../auth/jwt.js";
import { asyncHandler, HttpError } from "../middleware/errorHandler.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";

function mapUserRow(row: Record<string, unknown>): UserDTO {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    role: row.role === "admin" ? "admin" : "fan",
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export function createAuthRouter(deps: {
  pool: DbPool;
  jwtSecret: string;
  jwtExpiresIn: string;
  requireAuth: ReturnType<typeof import("../middleware/auth.js").createAuthMiddleware>["requireAuth"];
}): Router {
  const router = Router();

  router.post(
    "/signup",
    asyncHandler(async (req, res) => {
      const input = signupSchema.parse(req.body);
      const passwordHash = await hashPassword(input.password);

      try {
        // Always assign role 'fan' on public signup (ignore any role field in request body)
        const result = await deps.pool.query(
          `INSERT INTO users (email, password_hash, name, role)
           VALUES ($1, $2, $3, 'fan')
           RETURNING id, email, name, role, created_at`,
          [input.email, passwordHash, input.name],
        );
        const user = mapUserRow(result.rows[0]);
        const token = signAuthToken(
          { sub: user.id, email: user.email, name: user.name, role: user.role },
          deps.jwtSecret,
          deps.jwtExpiresIn,
        );
        res.status(201).json({ token, user });
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr.code === "23505") {
          throw new HttpError(409, "An account with this email already exists", "EMAIL_EXISTS");
        }
        throw err;
      }
    }),
  );

  router.post(
    "/login",
    asyncHandler(async (req, res) => {
      const input = loginSchema.parse(req.body);
      const result = await deps.pool.query(
        `SELECT id, email, password_hash, name, role, created_at
         FROM users
         WHERE email = $1`,
        [input.email],
      );

      const row = result.rows[0];
      if (!row) {
        throw new HttpError(401, "Invalid email or password", "INVALID_CREDENTIALS");
      }

      const valid = await verifyPassword(input.password, String(row.password_hash));
      if (!valid) {
        throw new HttpError(401, "Invalid email or password", "INVALID_CREDENTIALS");
      }

      const user = mapUserRow(row);
      const token = signAuthToken(
        { sub: user.id, email: user.email, name: user.name, role: user.role },
        deps.jwtSecret,
        deps.jwtExpiresIn,
      );
      res.status(200).json({ token, user });
    }),
  );

  router.get(
    "/me",
    deps.requireAuth,
    asyncHandler(async (req, res) => {
      const claims = (req as AuthenticatedRequest).user!;
      const result = await deps.pool.query(
        "SELECT id, email, name, role, created_at FROM users WHERE id = $1",
        [claims.sub],
      );
      const row = result.rows[0];
      if (!row) {
        throw new HttpError(401, "Account not found", "UNAUTHORIZED");
      }
      res.status(200).json({ user: mapUserRow(row) });
    }),
  );

  return router;
}
