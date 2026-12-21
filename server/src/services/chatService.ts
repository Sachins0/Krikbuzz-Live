import type { ChatMessageDTO } from "@krikbuzz/shared";
import type { DbPool } from "../db/pool.js";
import { HttpError } from "../middleware/errorHandler.js";
import type { SlidingWindowLimiter } from "../middleware/rateLimit.js";
import type { LLMProvider } from "../ai/provider.js";
import { moderateChatMessage } from "../ai/moderation.js";
import type { PubSubBridge } from "../realtime/pubsub.js";

function mapChatRow(row: Record<string, unknown>): ChatMessageDTO {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    userId: String(row.user_id),
    userName: String(row.user_name),
    text: String(row.text),
    moderationMode: row.moderation_mode === "llm" ? "llm" : "fallback",
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export class RateLimitError extends HttpError {
  constructor(public readonly retryAfterSeconds: number) {
    super(
      429,
      `Rate limit exceeded (max 5 messages per 10 seconds). Try again in ${retryAfterSeconds}s.`,
      "RATE_LIMITED",
    );
  }
}

export class ChatService {
  constructor(
    private readonly pool: DbPool,
    private readonly pubsub: PubSubBridge,
    private readonly llm: LLMProvider,
    private readonly limiter: SlidingWindowLimiter,
  ) {}

  async listMessages(matchId: string, limit: number = 50): Promise<ChatMessageDTO[]> {
    const exists = await this.pool.query("SELECT 1 FROM matches WHERE id = $1", [matchId]);
    if (exists.rows.length === 0) {
      throw new HttpError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const safeLimit = Math.max(1, Math.min(200, limit));
    const res = await this.pool.query(
      `SELECT * FROM (
         SELECT * FROM chat_messages
         WHERE match_id = $1
         ORDER BY created_at DESC
         LIMIT $2
       ) recent
       ORDER BY created_at ASC`,
      [matchId, safeLimit],
    );
    return res.rows.map(mapChatRow);
  }

  async postMessage(params: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<ChatMessageDTO> {
    const exists = await this.pool.query("SELECT 1 FROM matches WHERE id = $1", [params.matchId]);
    if (exists.rows.length === 0) {
      throw new HttpError(404, `Match '${params.matchId}' not found`, "MATCH_NOT_FOUND");
    }

    // 1. Enforce 5 messages / 10 seconds per authenticated user
    const rl = await this.limiter.check(params.userId);
    if (!rl.allowed) {
      throw new RateLimitError(rl.retryAfterSeconds);
    }

    // 2. AI moderation BEFORE persistence or broadcast (blocks abuse with HTTP 422)
    const mod = await moderateChatMessage(params.text, this.llm);
    if (!mod.allowed) {
      throw new HttpError(
        422,
        `Message blocked by moderation: ${mod.reason ?? "Abusive content is not allowed"}`,
        "MODERATION_BLOCKED",
      );
    }

    // 3. Persist & broadcast realtime
    const inserted = await this.pool.query(
      `INSERT INTO chat_messages (match_id, user_id, user_name, text, moderation_mode)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [params.matchId, params.userId, params.userName, params.text, mod.mode],
    );

    const message = mapChatRow(inserted.rows[0]);
    await this.pubsub.publish(params.matchId, {
      type: "chat",
      matchId: params.matchId,
      message,
    });
    return message;
  }
}
