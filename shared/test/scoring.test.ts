import { describe, expect, it } from "vitest";
import {
  applyDelivery,
  computeRunRate,
  createInitialMatchState,
  formatOvers,
  getCurrentOverNumber,
  isLegalDelivery,
  type TeamLineup,
} from "../src/index.js";

const teamA: TeamLineup = {
  name: "Mumbai Strikers",
  shortName: "MST",
  batters: ["A. Sharma", "R. Verma", "S. Yadav", "H. Pandya", "T. Varma", "K. Nair"],
  bowlers: ["M. Starc", "J. Bumrah", "R. Ashwin"],
};

const teamB: TeamLineup = {
  name: "Bengaluru Royals",
  shortName: "BRY",
  batters: ["V. Kohli", "F. du Plessis", "G. Maxwell", "R. Patidar", "D. Karthik", "M. Siraj"],
  bowlers: ["J. Bumrah", "T. Boult", "Y. Chahal"],
};

describe("cricket scoring primitives", () => {
  it("distinguishes legal vs illegal deliveries", () => {
    expect(isLegalDelivery(null)).toBe(true);
    expect(isLegalDelivery("b")).toBe(true);
    expect(isLegalDelivery("lb")).toBe(true);
    expect(isLegalDelivery("wd")).toBe(false);
    expect(isLegalDelivery("nb")).toBe(false);
  });

  it("formats overs and computes run rate safely including 0 balls", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(1)).toBe("0.1");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(17)).toBe("2.5");
    expect(getCurrentOverNumber(0)).toBe(1);
    expect(getCurrentOverNumber(5)).toBe(1);
    expect(getCurrentOverNumber(6)).toBe(2);
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(12, 0)).toBe(0);
    expect(computeRunRate(10, 6)).toBe(10);
    expect(computeRunRate(15, 12)).toBe(7.5);
    expect(computeRunRate(10, 7)).toBe(8.57);
  });

  it("handles wides, no-balls with bat runs, byes, and leg-byes accurately", () => {
    let state = createInitialMatchState(teamA, teamB, 2);

    // Wide (1 extra, illegal, striker does NOT face ball, over stays 0.0)
    const wd = applyDelivery(state, { runsBat: 0, extrasType: "wd", extrasRuns: 1 });
    state = wd.nextState;
    expect(wd.isLegal).toBe(false);
    expect(wd.overLabel).toBe("0.0");
    expect(wd.snapshot.runs).toBe(1);
    expect(wd.snapshot.legalBalls).toBe(0);
    expect(wd.snapshot.overs).toBe("0.0");
    expect(wd.snapshot.striker?.balls).toBe(0);
    expect(wd.snapshot.bowler?.wides).toBe(1);
    expect(wd.snapshot.bowler?.runsConceded).toBe(1);
    expect(wd.snapshot.currentOverDeliveries).toBe(1);

    // No-ball + 4 off bat (5 total runs, illegal, batter gets 4 & 1 ball faced)
    const nb = applyDelivery(state, { runsBat: 4, extrasType: "nb", extrasRuns: 1 });
    state = nb.nextState;
    expect(nb.isLegal).toBe(false);
    expect(nb.totalRuns).toBe(5);
    expect(nb.snapshot.runs).toBe(6);
    expect(nb.snapshot.legalBalls).toBe(0);
    expect(nb.snapshot.striker?.runs).toBe(4);
    expect(nb.snapshot.striker?.fours).toBe(1);
    expect(nb.snapshot.striker?.balls).toBe(1);
    expect(nb.snapshot.bowler?.noBalls).toBe(1);
    expect(nb.snapshot.bowler?.runsConceded).toBe(6);

    // Leg-bye 1 (legal, team gets +1, batter gets 0 runs & 1 ball, bowler 0 runs conceded, strike swaps)
    const lb = applyDelivery(state, { runsBat: 0, extrasType: "lb", extrasRuns: 1 });
    state = lb.nextState;
    expect(lb.isLegal).toBe(true);
    expect(lb.overLabel).toBe("0.1");
    expect(lb.snapshot.runs).toBe(7);
    expect(lb.snapshot.legalBalls).toBe(1);
    expect(lb.snapshot.striker?.name).toBe("R. Verma");
    expect(lb.snapshot.bowler?.runsConceded).toBe(6);

    // Bye 2 (legal, team gets +2, strike does not swap)
    const bye = applyDelivery(state, { runsBat: 0, extrasType: "b", extrasRuns: 2 });
    state = bye.nextState;
    expect(bye.isLegal).toBe(true);
    expect(bye.overLabel).toBe("0.2");
    expect(bye.snapshot.runs).toBe(9);
    expect(bye.snapshot.striker?.name).toBe("R. Verma");
    expect(bye.snapshot.bowler?.runsConceded).toBe(6);
  });

  it("rotates strike, changes bowler on over end, and tracks wickets/run-outs", () => {
    let state = createInitialMatchState(teamA, teamB, 2);

    // 1 run swaps strike
    let r = applyDelivery(state, { runsBat: 1 });
    state = r.nextState;
    expect(state.innings1.strikerName).toBe("R. Verma");

    // Wicket (caught) credits bowler and brings in #3 batter
    r = applyDelivery(state, { runsBat: 0, isWicket: true, wicketType: "caught" });
    state = r.nextState;
    expect(r.dismissedBatter).toBe("R. Verma");
    expect(r.snapshot.wickets).toBe(1);
    expect(r.snapshot.bowler?.wickets).toBe(1);
    expect(state.innings1.strikerName).toBe("S. Yadav");

    // Run out does NOT credit bowler
    r = applyDelivery(state, { runsBat: 0, isWicket: true, wicketType: "run_out" });
    state = r.nextState;
    expect(r.snapshot.wickets).toBe(2);
    expect(r.snapshot.bowler?.wickets).toBe(1);

    // Finish over 1 (3 more legal balls: 0, 6, 4)
    r = applyDelivery(state, { runsBat: 0 });
    state = r.nextState;
    r = applyDelivery(state, { runsBat: 6 });
    state = r.nextState;
    expect(r.overCompleted).toBe(false);

    r = applyDelivery(state, { runsBat: 4 });
    state = r.nextState;
    expect(r.overCompleted).toBe(true);
    expect(r.overCompletedRuns).toBe(11);
    expect(r.overLabel).toBe("1.0");
    expect(r.snapshot.overs).toBe("1.0");
    expect(r.snapshot.runRate).toBe(11);
    expect(r.snapshot.currentOverNumber).toBe(2);
    expect(r.snapshot.currentOverDeliveries).toBe(0);
    // Bowler changed from J. Bumrah
    expect(state.innings1.currentBowlerName).not.toBe("J. Bumrah");
  });

  it("transitions innings 1 -> innings_break -> innings 2 -> match completion (chase)", () => {
    let state = createInitialMatchState(teamA, teamB, 1);

    // Innings 1: 6 legal balls scoring 10 total
    for (const runsBat of [1, 4, 0, 1, 4, 0]) {
      const r = applyDelivery(state, { runsBat });
      state = r.nextState;
    }
    expect(state.status).toBe("innings_break");
    expect(state.target).toBe(11);
    expect(state.innings1.completed).toBe(true);

    // Innings 2: chase in 2 sixes
    let r = applyDelivery(state, { runsBat: 6 });
    state = r.nextState;
    expect(state.status).toBe("live");
    expect(state.currentInnings).toBe(2);
    expect(r.snapshot.requiredRuns).toBe(5);

    r = applyDelivery(state, { runsBat: 6 });
    state = r.nextState;
    expect(r.inningsCompleted).toBe(true);
    expect(r.matchCompleted).toBe(true);
    expect(state.status).toBe("completed");
    expect(state.resultText).toContain("BRY won by");
  });
});
