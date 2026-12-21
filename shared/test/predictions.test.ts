import { describe, expect, it } from "vitest";
import {
  applyDelivery,
  checkPredictionAllowed,
  createInitialMatchState,
  getBucketForRuns,
  getPredictableWindow,
  scorePrediction,
  type TeamLineup,
} from "../src/index.js";

const teamA: TeamLineup = {
  name: "Mumbai Strikers",
  shortName: "MST",
  batters: ["A", "B", "C", "D", "E", "F"],
  bowlers: ["X", "Y", "Z"],
};

const teamB: TeamLineup = {
  name: "Chennai Kings",
  shortName: "CSK",
  batters: ["P", "Q", "R", "S", "T", "U"],
  bowlers: ["M", "N", "O"],
};

describe("prediction buckets & scoring matrix", () => {
  it("maps run totals into exact buckets", () => {
    expect(getBucketForRuns(0)).toBe("0-5");
    expect(getBucketForRuns(5)).toBe("0-5");
    expect(getBucketForRuns(6)).toBe("6-10");
    expect(getBucketForRuns(10)).toBe("6-10");
    expect(getBucketForRuns(11)).toBe("11+");
    expect(getBucketForRuns(36)).toBe("11+");
  });

  it("scores all 9 (predicted x actual) combinations correctly (10 / 3 / 0)", () => {
    // Actual in 0-5 (e.g. 4)
    expect(scorePrediction("0-5", 4).points).toBe(10);
    expect(scorePrediction("6-10", 4).points).toBe(3);
    expect(scorePrediction("11+", 4).points).toBe(0);

    // Actual in 6-10 (e.g. 8)
    expect(scorePrediction("0-5", 8).points).toBe(3);
    expect(scorePrediction("6-10", 8).points).toBe(10);
    expect(scorePrediction("11+", 8).points).toBe(3);

    // Actual in 11+ (e.g. 14)
    expect(scorePrediction("0-5", 14).points).toBe(0);
    expect(scorePrediction("6-10", 14).points).toBe(3);
    expect(scorePrediction("11+", 14).points).toBe(10);
  });
});

describe("prediction locking rules (IPL 1-indexed overs)", () => {
  it("allows over 1 before any ball, locks immediately even on a wide", () => {
    let state = createInitialMatchState(teamA, teamB, 5);
    expect(getPredictableWindow(state)).toEqual({
      innings: 1,
      minOver: 1,
      maxOver: 5,
      isOpen: true,
    });
    expect(checkPredictionAllowed(state, 1, 1).allowed).toBe(true);
    expect(checkPredictionAllowed(state, 1, 2).allowed).toBe(true);
    expect(checkPredictionAllowed(state, 2, 1).allowed).toBe(false);

    // First delivery is a wide -> over 1 MUST be locked even though legalBalls is still 0
    state = applyDelivery(state, { runsBat: 0, extrasType: "wd", extrasRuns: 1 }).nextState;
    expect(getPredictableWindow(state).minOver).toBe(2);
    expect(checkPredictionAllowed(state, 1, 1)).toMatchObject({
      allowed: false,
      code: "OVER_LOCKED",
    });
    expect(checkPredictionAllowed(state, 1, 2).allowed).toBe(true);
  });

  it("opens innings 2 over 1 during innings_break and closes when match completes", () => {
    let state = createInitialMatchState(teamA, teamB, 1);
    for (let i = 0; i < 6; i++) {
      state = applyDelivery(state, { runsBat: 1 }).nextState;
    }
    expect(state.status).toBe("innings_break");
    expect(getPredictableWindow(state)).toEqual({
      innings: 2,
      minOver: 1,
      maxOver: 1,
      isOpen: true,
    });
    expect(checkPredictionAllowed(state, 2, 1).allowed).toBe(true);
    expect(checkPredictionAllowed(state, 1, 1).allowed).toBe(false);

    // Finish innings 2
    state = applyDelivery(state, { runsBat: 6 }).nextState;
    state = applyDelivery(state, { runsBat: 1 }).nextState;
    expect(state.status).toBe("completed");
    expect(checkPredictionAllowed(state, 2, 1)).toMatchObject({
      allowed: false,
      code: "MATCH_COMPLETED",
    });
  });
});
