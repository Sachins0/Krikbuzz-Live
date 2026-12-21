import { z } from "zod";

export type Role = "fan" | "admin";
export type PredictionBucket = "0-5" | "6-10" | "11+";
export type ExtrasType = "wd" | "nb" | "b" | "lb";
export type WicketType =
  | "bowled"
  | "caught"
  | "lbw"
  | "run_out"
  | "stumped"
  | "hit_wicket";
export type MatchStatus = "upcoming" | "live" | "innings_break" | "completed";
export type AIMode = "llm" | "fallback";

export const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"] as const;
export const EXTRAS_TYPES = ["wd", "nb", "b", "lb"] as const;
export const WICKET_TYPES = [
  "bowled",
  "caught",
  "lbw",
  "run_out",
  "stumped",
  "hit_wicket",
] as const;

// -----------------------------------------------------------------------------
// Request Validation Schemas (Tier 1 Contracts)
// -----------------------------------------------------------------------------

export const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email("Valid email is required").max(255),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters"),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Valid email is required").max(255),
  password: z.string().min(1, "Password is required").max(128),
});

export const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1, "Over uses 1-indexed IPL numbering (minimum 1)").max(50),
  bucket: z.enum(PREDICTION_BUCKETS),
});

export const chatPostSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(500, "Message must be at most 500 characters"),
});

export const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, "Question must be at least 2 characters")
    .max(400, "Question must be at most 400 characters"),
});

export const manualOutcomeSchema = z.object({
  runsBat: z.number().int().min(0).max(6).default(0),
  extrasType: z.enum(EXTRAS_TYPES).nullable().optional().default(null),
  extrasRuns: z.number().int().min(0).max(7).optional().default(0),
  isWicket: z.boolean().optional().default(false),
  wicketType: z.enum(WICKET_TYPES).nullable().optional().default(null),
});

export const simulateSchema = z
  .object({
    action: z.enum(["ball", "start", "stop"]).optional().default("ball"),
    count: z.number().int().min(1).max(30).optional().default(1),
    outcome: manualOutcomeSchema.optional(),
  })
  .optional()
  .default({ action: "ball", count: 1 });

export const sinceQuerySchema = z
  .string()
  .optional()
  .transform((val, ctx) => {
    if (val === undefined || val === "") return 0;
    if (!/^\d+$/.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "since must be a non-negative integer",
      });
      return z.NEVER;
    }
    const parsed = Number(val);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "since must be a safe non-negative integer",
      });
      return z.NEVER;
    }
    return parsed;
  });

export const pushSubscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(1).max(500),
    auth: z.string().min(1).max(500),
  }),
  matchId: z.string().min(1).max(100).optional().default("demo"),
});

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
});

// -----------------------------------------------------------------------------
// Domain & DTO Interfaces
// -----------------------------------------------------------------------------

export interface ApiErrorBody {
  error: string;
  code: string;
}

export interface UserDTO {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: UserDTO;
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface ScoreSnapshot {
  innings: 1 | 2;
  battingTeam: string;
  battingTeamShort: string;
  bowlingTeam: string;
  bowlingTeamShort: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  requiredRunRate: number | null;
  currentOverNumber: number; // 1-indexed IPL over
  currentOverDeliveries: number; // total deliveries (incl extras) in current over
  currentOverRuns: number;
  striker: BatterStat | null;
  nonStriker: BatterStat | null;
  bowler: BowlerStat | null;
  recentBalls: string[]; // e.g. ["1", "4", "W", "wd", "0", "6"]
  status: MatchStatus;
  resultText: string | null;
  firstInningsScore: {
    team: string;
    teamShort: string;
    runs: number;
    wickets: number;
    overs: string;
  } | null;
}

export interface BallDTO {
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number; // 1-indexed IPL over
  ballInOver: number; // legal ball index within over (0 if first ball was wide/nb, else 1..6)
  label: string; // e.g. "0.4" or "1.0"
  shortBadge: string; // e.g. "4", "6", "W", "wd", "nb", "1lb", "•"
  isLegal: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extrasType: ExtrasType | null;
  extrasRuns: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  scorecard: ScoreSnapshot;
  commentary: string | null;
  commentaryMode: AIMode | null;
  createdAt: string;
  emittedAt?: number;
}

export interface MatchSummaryDTO {
  id: string;
  title: string;
  shortTitle: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  venue: string;
  oversPerInnings: number;
  status: MatchStatus;
  currentCycle: number;
  currentInnings: 1 | 2;
  currentSeq: number;
  tossSummary: string;
  isDemo: boolean;
  scorecard: ScoreSnapshot;
  updatedAt: string;
}

export interface InningsSummaryDTO {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  teamName: string;
  summaryText: string;
  highlights: string[];
  mode: AIMode;
  createdAt: string;
}

export interface MatchDetailDTO extends MatchSummaryDTO {
  batters: Record<"1" | "2", BatterStat[]>;
  bowlers: Record<"1" | "2", BowlerStat[]>;
  summaries: InningsSummaryDTO[];
  predictableWindow: {
    innings: 1 | 2;
    minOver: number;
    maxOver: number;
    isOpen: boolean;
  };
}

export interface PredictionDTO {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntryDTO {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalPredictions: number;
}

export interface ChatMessageDTO {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationMode: AIMode;
  createdAt: string;
}

export interface AskResponseDTO {
  answer: string;
  sources: string[];
  grounded: boolean;
  mode: AIMode;
}

// -----------------------------------------------------------------------------
// WebSocket Envelopes (Distinct `type` per C-15 / D-10)
// -----------------------------------------------------------------------------

export interface WsWelcomeMessage {
  type: "welcome";
  matchId: string;
  currentSeq: number;
  replayingFrom: number | null;
}

export interface WsBallMessage extends BallDTO {
  type: "ball";
  emittedAt: number;
}

export interface WsCommentaryMessage {
  type: "commentary";
  matchId: string;
  seq: number;
  commentary: string;
  mode: AIMode;
}

export interface WsChatMessage {
  type: "chat";
  matchId: string;
  message: ChatMessageDTO;
}

export interface WsLeaderboardMessage {
  type: "leaderboard";
  matchId: string;
  leaderboard: LeaderboardEntryDTO[];
}

export interface WsInningsSummaryMessage {
  type: "innings_summary";
  matchId: string;
  summary: InningsSummaryDTO;
}

export interface WsMatchStateMessage {
  type: "match_state";
  matchId: string;
  match: MatchSummaryDTO;
}

export interface WsErrorMessage {
  type: "error";
  code: string;
  message: string;
}

export type WsServerMessage =
  | WsWelcomeMessage
  | WsBallMessage
  | WsCommentaryMessage
  | WsChatMessage
  | WsLeaderboardMessage
  | WsInningsSummaryMessage
  | WsMatchStateMessage
  | WsErrorMessage;
