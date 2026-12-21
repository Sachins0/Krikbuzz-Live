import { PREDICTION_BUCKETS, type PredictionBucket } from "./contracts.js";
import type { MatchEngineState } from "./scoring.js";
import { getCurrentOverNumber } from "./scoring.js";

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export interface PredictionScoreResult {
  actualBucket: PredictionBucket;
  points: 0 | 3 | 10;
  outcome: "exact" | "adjacent" | "miss";
}

export function scorePrediction(
  predicted: PredictionBucket,
  actualRuns: number,
): PredictionScoreResult {
  const actualBucket = getBucketForRuns(actualRuns);
  const predIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const diff = Math.abs(predIdx - actualIdx);

  if (diff === 0) {
    return { actualBucket, points: 10, outcome: "exact" };
  }
  if (diff === 1) {
    return { actualBucket, points: 3, outcome: "adjacent" };
  }
  return { actualBucket, points: 0, outcome: "miss" };
}

export interface PredictableWindow {
  innings: 1 | 2;
  minOver: number; // earliest unstarted 1-indexed IPL over
  maxOver: number;
  isOpen: boolean;
}

export function getPredictableWindow(state: MatchEngineState): PredictableWindow {
  if (state.status === "completed") {
    return {
      innings: state.currentInnings,
      minOver: state.oversPerInnings + 1,
      maxOver: state.oversPerInnings,
      isOpen: false,
    };
  }

  if (state.status === "innings_break" && state.currentInnings === 1) {
    return {
      innings: 2,
      minOver: 1,
      maxOver: state.oversPerInnings,
      isOpen: true,
    };
  }

  const inn =
    state.currentInnings === 2 && state.innings2 ? state.innings2 : state.innings1;
  const activeOver = getCurrentOverNumber(inn.legalBalls);
  // If even 1 delivery (incl. wide/no-ball) has been bowled in activeOver, it is locked.
  const minOver = inn.currentOverDeliveries > 0 ? activeOver + 1 : activeOver;

  return {
    innings: inn.innings,
    minOver,
    maxOver: state.oversPerInnings,
    isOpen: minOver <= state.oversPerInnings,
  };
}

export interface LockCheckResult {
  allowed: boolean;
  reason?: string;
  code?: "MATCH_COMPLETED" | "INVALID_INNINGS" | "INVALID_OVER" | "OVER_LOCKED";
}

export function checkPredictionAllowed(
  state: MatchEngineState,
  targetInnings: number,
  targetOver: number,
): LockCheckResult {
  if (state.status === "completed") {
    return {
      allowed: false,
      code: "MATCH_COMPLETED",
      reason: "Match is completed; predictions are closed",
    };
  }

  const window = getPredictableWindow(state);

  if (targetOver < 1 || targetOver > state.oversPerInnings) {
    return {
      allowed: false,
      code: "INVALID_OVER",
      reason: `Over must be between 1 and ${state.oversPerInnings} (1-indexed IPL convention)`,
    };
  }

  if (targetInnings !== window.innings) {
    return {
      allowed: false,
      code: "INVALID_INNINGS",
      reason: `Predictions are currently only open for innings ${window.innings}`,
    };
  }

  if (!window.isOpen || targetOver < window.minOver) {
    return {
      allowed: false,
      code: "OVER_LOCKED",
      reason: `Over ${targetOver} of innings ${targetInnings} has already started or finished and is locked`,
    };
  }

  return { allowed: true };
}
