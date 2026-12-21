import { describe, expect, it } from "vitest";
import type { BallDTO } from "@krikbuzz/shared";
import { formatWicketPushPayload } from "../../src/services/pushService.js";

describe("B1 Web Push wicket payload", () => {
  it("formats concise wicket alert JSON payload", () => {
    const ball: BallDTO = {
      seq: 12,
      matchId: "demo",
      cycle: 1,
      innings: 1,
      over: 2,
      ballInOver: 6,
      label: "2.0",
      shortBadge: "W",
      isLegal: true,
      batter: "R. Sharma",
      nonStriker: "S. Yadav",
      bowler: "B. Kumar",
      runsBat: 0,
      extrasType: null,
      extrasRuns: 0,
      totalRuns: 0,
      isWicket: true,
      wicketType: "bowled",
      dismissedBatter: "R. Sharma",
      commentary: null,
      commentaryMode: null,
      createdAt: new Date().toISOString(),
      scorecard: {
        innings: 1,
        battingTeam: "Mumbai Strikers",
        battingTeamShort: "MST",
        bowlingTeam: "Bengaluru Royals",
        bowlingTeamShort: "BRY",
        runs: 22,
        wickets: 2,
        legalBalls: 12,
        overs: "2.0",
        runRate: 11,
        target: null,
        requiredRuns: null,
        requiredRunRate: null,
        currentOverNumber: 3,
        currentOverDeliveries: 0,
        currentOverRuns: 0,
        striker: null,
        nonStriker: null,
        bowler: null,
        recentBalls: ["W"],
        status: "live",
        resultText: null,
        firstInningsScore: null,
      },
    };
    const parsed = JSON.parse(formatWicketPushPayload(ball)) as {
      title: string;
      body: string;
      tag: string;
    };
    expect(parsed.title).toContain("WICKET!");
    expect(parsed.title).toContain("MST 22/2");
    expect(parsed.body).toContain("R. Sharma");
    expect(parsed.body).toContain("bowled");
    expect(parsed.tag).toBe("wicket-demo-12");
  });
});
