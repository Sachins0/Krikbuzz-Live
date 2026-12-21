import webpush from "web-push";
import type { BallDTO } from "@krikbuzz/shared";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { HttpError } from "../middleware/errorHandler.js";

export function formatWicketPushPayload(ball: BallDTO): string {
  const how = (ball.wicketType ?? "out").replace("_", " ");
  return JSON.stringify({
    title: `WICKET! ${ball.scorecard.battingTeamShort} ${ball.scorecard.runs}/${ball.scorecard.wickets}`,
    body: `${ball.dismissedBatter ?? ball.batter} is ${how} off ${ball.bowler} (${ball.label} ov)`,
    tag: `wicket-${ball.matchId}-${ball.seq}`,
    url: "/",
    matchId: ball.matchId,
    seq: ball.seq,
  });
}

export class PushService {
  private readonly enabled: boolean;
  private readonly publicKey: string;

  constructor(
    private readonly pool: DbPool,
    config: Pick<AppConfig, "VAPID_PUBLIC_KEY" | "VAPID_PRIVATE_KEY" | "VAPID_SUBJECT">,
  ) {
    this.publicKey = config.VAPID_PUBLIC_KEY || "";
    this.enabled = Boolean(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY);
    if (this.enabled) {
      webpush.setVapidDetails(
        config.VAPID_SUBJECT || "mailto:admin@krikbuzz.live",
        config.VAPID_PUBLIC_KEY,
        config.VAPID_PRIVATE_KEY,
      );
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getPublicKey(): string | null {
    return this.enabled ? this.publicKey : null;
  }

  async saveSubscription(params: {
    userId: string | null;
    matchId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<void> {
    const exists = await this.pool.query("SELECT 1 FROM matches WHERE id = $1", [params.matchId]);
    if (exists.rows.length === 0) {
      throw new HttpError(404, `Match '${params.matchId}' not found`, "MATCH_NOT_FOUND");
    }
    await this.pool.query(
      `INSERT INTO push_subscriptions (user_id, match_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           match_id = EXCLUDED.match_id,
           p256dh = EXCLUDED.p256dh,
           auth = EXCLUDED.auth`,
      [params.userId, params.matchId, params.endpoint, params.p256dh, params.auth],
    );
  }

  async removeSubscription(endpoint: string): Promise<void> {
    await this.pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [endpoint]);
  }

  async sendWicketAlert(ball: BallDTO): Promise<number> {
    if (!this.enabled || !ball.isWicket) return 0;

    const subs = await this.pool.query<{
      id: string;
      endpoint: string;
      p256dh: string;
      auth: string;
    }>(
      `SELECT id, endpoint, p256dh, auth
       FROM push_subscriptions
       WHERE match_id = $1 OR match_id IS NULL`,
      [ball.matchId],
    );

    if (subs.rows.length === 0) return 0;

    const payload = formatWicketPushPayload(ball);
    let sent = 0;

    await Promise.allSettled(
      subs.rows.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
          );
          sent += 1;
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await this.pool.query("DELETE FROM push_subscriptions WHERE id = $1", [sub.id]);
          }
        }
      }),
    );

    return sent;
  }
}
