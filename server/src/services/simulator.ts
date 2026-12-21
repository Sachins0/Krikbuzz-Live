import type { BallDTO, DeliveryInput, MatchSummaryDTO, WicketType } from "@krikbuzz/shared";
import type { MatchService } from "./matchService.js";

const WICKET_TYPES: WicketType[] = ["caught", "bowled", "lbw", "caught", "run_out", "stumped"];

/**
 * Generates realistic IPL-style T5/T20 cricket deliveries.
 * Approximate scoring distribution: ~9.0 RPO with extras and occasional wickets.
 */
export function generateRandomDelivery(rng: () => number = Math.random): DeliveryInput {
  const roll = rng();

  if (roll < 0.04) {
    return { runsBat: 0, extrasType: "wd", extrasRuns: rng() < 0.1 ? 2 : 1 };
  }
  if (roll < 0.06) {
    const batOnNb = rng() < 0.4 ? 0 : rng() < 0.7 ? 1 : rng() < 0.9 ? 4 : 6;
    return { runsBat: batOnNb, extrasType: "nb", extrasRuns: 1 };
  }
  if (roll < 0.075) {
    return { runsBat: 0, extrasType: rng() < 0.5 ? "lb" : "b", extrasRuns: rng() < 0.8 ? 1 : 2 };
  }
  if (roll < 0.135) {
    const wt = WICKET_TYPES[Math.floor(rng() * WICKET_TYPES.length)];
    return { runsBat: 0, isWicket: true, wicketType: wt };
  }
  if (roll < 0.36) return { runsBat: 0 };
  if (roll < 0.68) return { runsBat: 1 };
  if (roll < 0.78) return { runsBat: 2 };
  if (roll < 0.80) return { runsBat: 3 };
  if (roll < 0.92) return { runsBat: 4 };
  return { runsBat: 6 };
}

export class BallSimulator {
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;

  constructor(
    private readonly matchService: MatchService,
    private readonly matchId: string = "demo",
    private readonly intervalMs: number = 2800,
  ) {}

  isRunning(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.inFlight) return;
      this.inFlight = true;
      void this.step(1)
        .catch((err) => {
          console.warn("[simulator] tick error:", (err as Error).message);
        })
        .finally(() => {
          this.inFlight = false;
        });
    }, this.intervalMs);
    this.timer.unref?.();
    console.log(`[simulator] Started auto-simulator for '${this.matchId}' every ${this.intervalMs}ms`);
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    console.log(`[simulator] Stopped auto-simulator for '${this.matchId}'`);
  }

  async step(
    count: number = 1,
    manualOutcome?: DeliveryInput,
    targetMatchId: string = this.matchId,
  ): Promise<{ balls: BallDTO[]; match: MatchSummaryDTO }> {
    const balls: BallDTO[] = [];
    let lastMatch!: MatchSummaryDTO;

    const total = Math.max(1, Math.min(30, count));
    for (let i = 0; i < total; i++) {
      const delivery = manualOutcome ?? generateRandomDelivery();
      const result = await this.matchService.recordDelivery(targetMatchId, delivery);
      balls.push(result.ball);
      lastMatch = result.match;
    }

    return { balls, match: lastMatch };
  }
}
