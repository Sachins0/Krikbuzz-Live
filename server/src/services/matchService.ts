import type {
  AIMode,
  BallDTO,
  DeliveryInput,
  InningsSummaryDTO,
  MatchDetailDTO,
  MatchEngineState,
  MatchStatus,
  MatchSummaryDTO,
  ScoreSnapshot,
  WicketType,
  ExtrasType,
} from "@krikbuzz/shared";
import {
  applyDelivery,
  createInitialMatchState,
  getPredictableWindow,
  getScoreSnapshot,
} from "@krikbuzz/shared";
import { withTransaction, type DbPool } from "../db/pool.js";
import { HttpError } from "../middleware/errorHandler.js";
import type { PubSubBridge } from "../realtime/pubsub.js";
import { ballDtoToWsMessage } from "../realtime/hub.js";
import type { LLMProvider } from "../ai/provider.js";
import { generateBallCommentary } from "../ai/commentary.js";
import { generateInningsSummary } from "../ai/summary.js";
import { buildMatchStatsSnapshot, type MatchStatsSnapshot } from "../ai/ask.js";
import { getLeaderboard, scoreCompletedOver } from "./predictionService.js";
import type { PushService } from "./pushService.js";

interface MatchRow {
  id: string;
  title: string;
  short_title: string;
  team_a: string;
  team_b: string;
  team_a_short: string;
  team_b_short: string;
  venue: string;
  overs_per_innings: number;
  status: MatchStatus;
  current_cycle: number;
  current_innings: 1 | 2;
  next_seq: string;
  is_demo: boolean;
  loop_forever: boolean;
  toss_summary: string;
  state_json: MatchEngineState;
  updated_at: string | Date;
}

function mapMatchSummary(row: MatchRow): MatchSummaryDTO {
  const scorecard = getScoreSnapshot(row.state_json);
  return {
    id: row.id,
    title: row.title,
    shortTitle: row.short_title,
    teamA: row.team_a,
    teamB: row.team_b,
    teamAShort: row.team_a_short,
    teamBShort: row.team_b_short,
    venue: row.venue,
    oversPerInnings: Number(row.overs_per_innings),
    status: row.status,
    currentCycle: Number(row.current_cycle),
    currentInnings: Number(row.current_innings) as 1 | 2,
    currentSeq: Math.max(0, Number(row.next_seq) - 1),
    tossSummary: row.toss_summary,
    isDemo: Boolean(row.is_demo),
    scorecard,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function mapBallRow(row: Record<string, unknown>): BallDTO {
  return {
    seq: Number(row.seq),
    matchId: String(row.match_id),
    cycle: Number(row.cycle),
    innings: Number(row.innings) as 1 | 2,
    over: Number(row.over_number),
    ballInOver: Number(row.ball_in_over),
    label: String(row.label),
    shortBadge: String(row.short_badge),
    isLegal: Boolean(row.is_legal),
    batter: String(row.batter),
    nonStriker: String(row.non_striker),
    bowler: String(row.bowler),
    runsBat: Number(row.runs_bat),
    extrasType: (row.extras_type as ExtrasType | null) ?? null,
    extrasRuns: Number(row.extras_runs),
    totalRuns: Number(row.total_runs),
    isWicket: Boolean(row.is_wicket),
    wicketType: (row.wicket_type as WicketType | null) ?? null,
    dismissedBatter: row.dismissed_batter ? String(row.dismissed_batter) : null,
    scorecard: row.score_snapshot as ScoreSnapshot,
    commentary: row.commentary ? String(row.commentary) : null,
    commentaryMode: (row.commentary_mode as AIMode | null) ?? null,
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mapSummaryRow(row: Record<string, unknown>): InningsSummaryDTO {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    cycle: Number(row.cycle),
    innings: Number(row.innings) as 1 | 2,
    teamName: String(row.team_name),
    summaryText: String(row.summary_text),
    highlights: Array.isArray(row.highlights) ? row.highlights.map(String) : [],
    mode: row.mode as AIMode,
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export interface MatchServiceDeps {
  pool: DbPool;
  pubsub: PubSubBridge;
  llm: LLMProvider;
  commentaryLlmEnabled: boolean;
  pushService: PushService;
}

export class MatchService {
  private readonly pool: DbPool;
  private readonly pubsub: PubSubBridge;
  private readonly llm: LLMProvider;
  private readonly commentaryLlmEnabled: boolean;
  private readonly pushService: PushService;

  constructor(deps: MatchServiceDeps) {
    this.pool = deps.pool;
    this.pubsub = deps.pubsub;
    this.llm = deps.llm;
    this.commentaryLlmEnabled = deps.commentaryLlmEnabled;
    this.pushService = deps.pushService;
  }

  async matchExists(matchId: string): Promise<boolean> {
    const res = await this.pool.query("SELECT 1 FROM matches WHERE id = $1", [matchId]);
    return res.rows.length > 0;
  }

  async getCurrentSeq(matchId: string): Promise<number> {
    const res = await this.pool.query<{ next_seq: string }>(
      "SELECT next_seq FROM matches WHERE id = $1",
      [matchId],
    );
    if (!res.rows[0]) return 0;
    return Math.max(0, Number(res.rows[0].next_seq) - 1);
  }

  async listMatches(): Promise<MatchSummaryDTO[]> {
    const res = await this.pool.query<MatchRow>(
      "SELECT * FROM matches ORDER BY is_demo DESC, created_at ASC",
    );
    return res.rows.map(mapMatchSummary);
  }

  async getMatchSummaries(matchId: string): Promise<InningsSummaryDTO[]> {
    const exists = await this.matchExists(matchId);
    if (!exists) throw new HttpError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    const res = await this.pool.query(
      `SELECT * FROM innings_summaries
       WHERE match_id = $1
       ORDER BY cycle DESC, innings DESC
       LIMIT 10`,
      [matchId],
    );
    return res.rows.map(mapSummaryRow);
  }

  async getMatchDetail(matchId: string): Promise<MatchDetailDTO> {
    const res = await this.pool.query<MatchRow>("SELECT * FROM matches WHERE id = $1", [matchId]);
    const row = res.rows[0];
    if (!row) {
      throw new HttpError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const summary = mapMatchSummary(row);
    const state = row.state_json;
    const sumRes = await this.pool.query(
      `SELECT * FROM innings_summaries
       WHERE match_id = $1 AND cycle = $2
       ORDER BY innings ASC`,
      [matchId, summary.currentCycle],
    );

    return {
      ...summary,
      batters: {
        "1": state.innings1.batters,
        "2": state.innings2?.batters ?? [],
      },
      bowlers: {
        "1": state.innings1.bowlers,
        "2": state.innings2?.bowlers ?? [],
      },
      summaries: sumRes.rows.map(mapSummaryRow),
      predictableWindow: getPredictableWindow(state),
    };
  }

  async getBallsSince(matchId: string, since: number): Promise<BallDTO[]> {
    const exists = await this.matchExists(matchId);
    if (!exists) {
      throw new HttpError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }
    const res = await this.pool.query(
      `SELECT * FROM balls
       WHERE match_id = $1 AND seq > $2
       ORDER BY seq ASC`,
      [matchId, since],
    );
    return res.rows.map(mapBallRow);
  }

  /**
   * Commits a delivery atomically with monotonic `seq`, publishes `type: "ball"`
   * immediately (<100ms), and triggers async AI commentary, G2 summary, and B1 push.
   */
  async recordDelivery(
    matchId: string,
    input: DeliveryInput,
  ): Promise<{ ball: BallDTO; match: MatchSummaryDTO }> {
    const committed = await withTransaction(this.pool, async (client) => {
      const res = await client.query<MatchRow>(
        "SELECT * FROM matches WHERE id = $1 FOR UPDATE",
        [matchId],
      );
      const row = res.rows[0];
      if (!row) {
        throw new HttpError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
      }

      let cycle = Number(row.current_cycle);
      let workingState = row.state_json;
      let cycleRolledOver = false;

      if (workingState.status === "completed") {
        if (!row.loop_forever) {
          throw new HttpError(409, "Match is completed", "MATCH_COMPLETED");
        }
        cycle += 1;
        workingState = createInitialMatchState(
          workingState.teamA,
          workingState.teamB,
          row.overs_per_innings,
        );
        cycleRolledOver = true;
      }

      const applied = applyDelivery(workingState, input);
      const seq = Number(row.next_seq);

      const inserted = await client.query(
        `INSERT INTO balls (
           match_id, seq, cycle, innings, over_number, ball_in_over,
           label, short_badge, is_legal, batter, non_striker, bowler,
           runs_bat, extras_type, extras_runs, total_runs,
           is_wicket, wicket_type, dismissed_batter, score_snapshot
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb
         ) RETURNING *`,
        [
          matchId,
          seq,
          cycle,
          applied.innings,
          applied.overNumber,
          applied.ballInOver,
          applied.overLabel,
          applied.shortBadge,
          applied.isLegal,
          applied.batter,
          applied.nonStriker,
          applied.bowler,
          applied.runsBat,
          applied.extrasType,
          applied.extrasRuns,
          applied.totalRuns,
          applied.isWicket,
          applied.wicketType,
          applied.dismissedBatter,
          JSON.stringify(applied.snapshot),
        ],
      );

      let scoredCount = 0;
      if (applied.overCompleted && applied.overCompletedRuns !== null) {
        scoredCount = await scoreCompletedOver(client, {
          matchId,
          cycle,
          innings: applied.innings,
          overNumber: applied.overNumber,
          actualRuns: applied.overCompletedRuns,
        });
      }

      const updatedMatchRes = await client.query<MatchRow>(
        `UPDATE matches
         SET status = $2,
             current_cycle = $3,
             current_innings = $4,
             next_seq = $5,
             state_json = $6::jsonb,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [
          matchId,
          applied.nextState.status,
          cycle,
          applied.nextState.currentInnings,
          seq + 1,
          JSON.stringify(applied.nextState),
        ],
      );

      return {
        ball: mapBallRow(inserted.rows[0]),
        match: mapMatchSummary(updatedMatchRes.rows[0]),
        nextState: applied.nextState,
        scoredCount,
        inningsCompleted: applied.inningsCompleted,
        completedInningsNum: applied.innings,
        cycle,
        cycleRolledOver,
        stateChanged:
          cycleRolledOver ||
          row.status !== applied.nextState.status ||
          Number(row.current_innings) !== applied.nextState.currentInnings,
      };
    });

    // 1. IMMEDIATE realtime fan-out — NEVER blocked by AI!
    const emittedAt = Date.now();
    await this.pubsub.publish(matchId, ballDtoToWsMessage(committed.ball, emittedAt));

    if (committed.stateChanged) {
      await this.pubsub.publish(matchId, {
        type: "match_state",
        matchId,
        match: committed.match,
      });
    }

    // 2. Live leaderboard broadcast if an over scored predictions
    if (committed.scoredCount > 0) {
      void getLeaderboard(this.pool, matchId)
        .then((leaderboard) =>
          this.pubsub.publish(matchId, {
            type: "leaderboard",
            matchId,
            leaderboard,
          }),
        )
        .catch((err) => console.warn("[match] leaderboard broadcast failed:", (err as Error).message));
    }

    // 3. Async non-blocking AI commentary (M6a / M6-02)
    void this.generateAndBroadcastCommentary(committed.ball);

    // 4. Async G2 innings summary (3 highlights) on innings end
    if (committed.inningsCompleted) {
      void this.generateAndBroadcastInningsSummary(
        matchId,
        committed.match.title,
        committed.cycle,
        committed.completedInningsNum,
        committed.nextState,
      );
    }

    // 5. Async B1 Web Push notification on wicket deliveries
    if (committed.ball.isWicket) {
      void this.pushService.sendWicketAlert(committed.ball).catch((err) => {
        console.warn("[push] wicket alert failed:", (err as Error).message);
      });
    }

    return { ball: committed.ball, match: committed.match };
  }

  private async generateAndBroadcastCommentary(ball: BallDTO): Promise<void> {
    try {
      const result = await generateBallCommentary(ball, this.llm, this.commentaryLlmEnabled);
      await this.pool.query(
        `UPDATE balls SET commentary = $3, commentary_mode = $4
         WHERE match_id = $1 AND seq = $2`,
        [ball.matchId, ball.seq, result.commentary, result.mode],
      );
      await this.pubsub.publish(ball.matchId, {
        type: "commentary",
        matchId: ball.matchId,
        seq: ball.seq,
        commentary: result.commentary,
        mode: result.mode,
      });
    } catch (err) {
      console.warn("[ai] commentary async error:", (err as Error).message);
    }
  }

  private async generateAndBroadcastInningsSummary(
    matchId: string,
    matchTitle: string,
    cycle: number,
    innings: 1 | 2,
    state: MatchEngineState,
  ): Promise<void> {
    try {
      const inn = innings === 2 && state.innings2 ? state.innings2 : state.innings1;
      const generated = await generateInningsSummary(
        {
          matchTitle,
          innings,
          teamName: inn.battingTeam,
          teamShort: inn.battingTeamShort,
          runs: inn.runs,
          wickets: inn.wickets,
          legalBalls: inn.legalBalls,
          extrasTotal: inn.extras.total,
          target: state.target,
          batters: inn.batters,
          bowlers: inn.bowlers,
        },
        this.llm,
      );

      const inserted = await this.pool.query(
        `INSERT INTO innings_summaries (
           match_id, cycle, innings, team_name, summary_text, highlights, mode
         ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)
         ON CONFLICT (match_id, cycle, innings) DO NOTHING
         RETURNING *`,
        [
          matchId,
          cycle,
          innings,
          inn.battingTeam,
          generated.summaryText,
          JSON.stringify(generated.highlights),
          generated.mode,
        ],
      );

      if (inserted.rows[0]) {
        const summary = mapSummaryRow(inserted.rows[0]);
        await this.pubsub.publish(matchId, {
          type: "innings_summary",
          matchId,
          summary,
        });
      }
    } catch (err) {
      console.warn("[ai] innings summary async error:", (err as Error).message);
    }
  }

  async buildStatsSnapshotForMatch(matchId: string): Promise<MatchStatsSnapshot> {
    const res = await this.pool.query<MatchRow>("SELECT * FROM matches WHERE id = $1", [matchId]);
    const row = res.rows[0];
    if (!row) {
      throw new HttpError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const state = row.state_json;
    const cycle = Number(row.current_cycle);

    const oversRes = await this.pool.query<{
      innings: number;
      over_number: number;
      runs: string;
      wickets: string;
    }>(
      `SELECT
         innings,
         over_number,
         COALESCE(SUM(total_runs), 0) AS runs,
         COUNT(*) FILTER (WHERE is_wicket) AS wickets
       FROM balls
       WHERE match_id = $1 AND cycle = $2
       GROUP BY innings, over_number
       ORDER BY innings ASC, over_number ASC`,
      [matchId, cycle],
    );

    const countRes = await this.pool.query<{ cnt: string }>(
      "SELECT COUNT(*) AS cnt FROM balls WHERE match_id = $1 AND cycle = $2",
      [matchId, cycle],
    );

    return buildMatchStatsSnapshot({
      matchId,
      title: row.title,
      venue: row.venue,
      cycle,
      status: row.status,
      oversPerInnings: Number(row.overs_per_innings),
      currentInnings: Number(row.current_innings) as 1 | 2,
      target: state.target,
      resultText: state.resultText,
      innings1: state.innings1,
      innings2: state.innings2,
      recentOvers: oversRes.rows.map((r) => ({
        innings: Number(r.innings) as 1 | 2,
        over: Number(r.over_number),
        runs: Number(r.runs),
        wickets: Number(r.wickets),
      })),
      totalBallsRecorded: Number(countRes.rows[0]?.cnt ?? 0),
    });
  }
}
