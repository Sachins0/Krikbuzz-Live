import type {
  LeaderboardEntryDTO,
  MatchEngineState,
  PredictionBucket,
  PredictionDTO,
} from "@krikbuzz/shared";
import { checkPredictionAllowed, scorePrediction } from "@krikbuzz/shared";
import { withTransaction, type DbClient, type DbPool } from "../db/pool.js";
import { HttpError } from "../middleware/errorHandler.js";

function mapPredictionRow(row: Record<string, unknown>): PredictionDTO {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    cycle: Number(row.cycle),
    userId: String(row.user_id),
    innings: Number(row.innings) as 1 | 2,
    over: Number(row.over_number),
    bucket: row.bucket as PredictionBucket,
    actualRuns: row.actual_runs === null ? null : Number(row.actual_runs),
    actualBucket: row.actual_bucket === null ? null : (row.actual_bucket as PredictionBucket),
    points: row.points === null ? null : Number(row.points),
    scoredAt: row.scored_at ? new Date(String(row.scored_at)).toISOString() : null,
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export async function placePrediction(
  pool: DbPool,
  params: {
    matchId: string;
    userId: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  },
): Promise<PredictionDTO> {
  return withTransaction(pool, async (client) => {
    const matchRes = await client.query<{
      id: string;
      current_cycle: number;
      state_json: MatchEngineState;
    }>(
      "SELECT id, current_cycle, state_json FROM matches WHERE id = $1 FOR UPDATE",
      [params.matchId],
    );

    const match = matchRes.rows[0];
    if (!match) {
      throw new HttpError(404, `Match '${params.matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const check = checkPredictionAllowed(match.state_json, params.innings, params.over);
    if (!check.allowed) {
      const status = check.code === "INVALID_OVER" ? 400 : 409;
      throw new HttpError(status, check.reason ?? "Prediction not allowed", check.code ?? "OVER_LOCKED");
    }

    try {
      const inserted = await client.query(
        `INSERT INTO predictions (match_id, cycle, user_id, innings, over_number, bucket)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [params.matchId, match.current_cycle, params.userId, params.innings, params.over, params.bucket],
      );
      return mapPredictionRow(inserted.rows[0]);
    } catch (err) {
      const pgErr = err as { code?: string };
      if (pgErr.code === "23505") {
        throw new HttpError(
          409,
          `You already placed a prediction for innings ${params.innings}, over ${params.over}`,
          "DUPLICATE_PREDICTION",
        );
      }
      throw err;
    }
  });
}

/**
 * Idempotently scores all unscored predictions for a completed over inside a transaction.
 */
export async function scoreCompletedOver(
  client: DbClient,
  params: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    overNumber: number;
    actualRuns: number;
  },
): Promise<number> {
  const unscored = await client.query<{ id: string; bucket: PredictionBucket }>(
    `SELECT id, bucket
     FROM predictions
     WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_number = $4 AND scored_at IS NULL
     FOR UPDATE`,
    [params.matchId, params.cycle, params.innings, params.overNumber],
  );

  if (unscored.rows.length === 0) return 0;

  for (const row of unscored.rows) {
    const scored = scorePrediction(row.bucket, params.actualRuns);
    await client.query(
      `UPDATE predictions
       SET actual_runs = $2, actual_bucket = $3, points = $4, scored_at = NOW()
       WHERE id = $1 AND scored_at IS NULL`,
      [row.id, params.actualRuns, scored.actualBucket, scored.points],
    );
  }

  return unscored.rows.length;
}

export async function getLeaderboard(
  pool: DbPool,
  matchId: string,
): Promise<LeaderboardEntryDTO[]> {
  const exists = await pool.query("SELECT 1 FROM matches WHERE id = $1", [matchId]);
  if (exists.rows.length === 0) {
    throw new HttpError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const res = await pool.query<{
    user_id: string;
    name: string;
    points: string;
    exact_hits: string;
    adjacent_hits: string;
    total_predictions: string;
  }>(
    `SELECT
       p.user_id,
       u.name,
       COALESCE(SUM(p.points), 0) AS points,
       COUNT(*) FILTER (WHERE p.points = 10) AS exact_hits,
       COUNT(*) FILTER (WHERE p.points = 3) AS adjacent_hits,
       COUNT(*) FILTER (WHERE p.scored_at IS NOT NULL) AS total_predictions
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.scored_at IS NOT NULL
     GROUP BY p.user_id, u.name
     ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, p.user_id ASC
     LIMIT 100`,
    [matchId],
  );

  return res.rows.map((row, idx) => ({
    rank: idx + 1,
    userId: row.user_id,
    name: row.name,
    points: Number(row.points),
    exactHits: Number(row.exact_hits),
    adjacentHits: Number(row.adjacent_hits),
    totalPredictions: Number(row.total_predictions),
  }));
}

export async function getUserPredictions(
  pool: DbPool,
  matchId: string,
  userId: string,
): Promise<PredictionDTO[]> {
  const exists = await pool.query("SELECT 1 FROM matches WHERE id = $1", [matchId]);
  if (exists.rows.length === 0) {
    throw new HttpError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const res = await pool.query(
    `SELECT * FROM predictions
     WHERE match_id = $1 AND user_id = $2
     ORDER BY created_at DESC
     LIMIT 100`,
    [matchId, userId],
  );
  return res.rows.map(mapPredictionRow);
}
