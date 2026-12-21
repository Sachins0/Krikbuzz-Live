import type {
  BatterStat,
  BowlerStat,
  ExtrasType,
  MatchStatus,
  ScoreSnapshot,
  WicketType,
} from "./contracts.js";

export interface TeamLineup {
  name: string;
  shortName: string;
  batters: string[]; // batting order (11 players)
  bowlers: string[]; // bowling rotation (5+ bowlers)
}

export interface InningsState {
  innings: 1 | 2;
  battingTeam: string;
  battingTeamShort: string;
  bowlingTeam: string;
  bowlingTeamShort: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  currentOverDeliveries: number; // ALL deliveries (incl wd/nb) in active over
  currentOverRuns: number;
  strikerName: string;
  nonStrikerName: string;
  nextBatterIndex: number;
  currentBowlerName: string;
  lastBowlerName: string | null;
  batters: BatterStat[];
  bowlers: BowlerStat[];
  recentBalls: string[];
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    total: number;
  };
  completed: boolean;
}

export interface MatchEngineState {
  oversPerInnings: number;
  teamA: TeamLineup;
  teamB: TeamLineup;
  status: MatchStatus;
  currentInnings: 1 | 2;
  target: number | null;
  resultText: string | null;
  innings1: InningsState;
  innings2: InningsState | null;
}

export interface DeliveryInput {
  runsBat: number;
  extrasType?: ExtrasType | null;
  extrasRuns?: number; // Total extra runs on this delivery (wd>=1, nb>=1, b>=1, lb>=1)
  isWicket?: boolean;
  wicketType?: WicketType | null;
  dismissedRole?: "striker" | "non_striker";
}

export interface AppliedDeliveryResult {
  nextState: MatchEngineState;
  innings: 1 | 2;
  overNumber: number; // 1-indexed IPL over
  ballInOver: number; // legal balls in that over after delivery (0 if 1st ball was wd/nb, else 1..6)
  overLabel: string; // e.g. "0.4" or "1.0"
  shortBadge: string;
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
  overCompleted: boolean;
  overCompletedRuns: number | null;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  snapshot: ScoreSnapshot;
}

export function isLegalDelivery(extrasType: ExtrasType | null | undefined): boolean {
  return extrasType !== "wd" && extrasType !== "nb";
}

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safe / 6);
  const balls = safe % 6;
  return `${completedOvers}.${balls}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function getCurrentOverNumber(legalBalls: number): number {
  return Math.floor(Math.max(0, legalBalls) / 6) + 1;
}

export function formatBallBadge(
  runsBat: number,
  extrasType: ExtrasType | null,
  extrasRuns: number,
  isWicket: boolean,
): string {
  if (isWicket) {
    if (extrasType === "wd") return `${extrasRuns > 1 ? extrasRuns : ""}wd+W`;
    if (extrasType === "nb") return `nb+W`;
    return "W";
  }
  if (extrasType === "wd") return extrasRuns === 1 ? "wd" : `${extrasRuns}wd`;
  if (extrasType === "nb") return runsBat === 0 ? "nb" : `nb+${runsBat}`;
  if (extrasType === "b") return `${extrasRuns}b`;
  if (extrasType === "lb") return `${extrasRuns}lb`;
  if (runsBat === 0) return "•";
  return String(runsBat);
}

function getOrCreateBatter(batters: BatterStat[], name: string): BatterStat {
  let found = batters.find((b) => b.name === name);
  if (!found) {
    found = {
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
      dismissal: null,
    };
    batters.push(found);
  }
  return found;
}

function getOrCreateBowler(bowlers: BowlerStat[], name: string): BowlerStat {
  let found = bowlers.find((b) => b.name === name);
  if (!found) {
    found = {
      name,
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
    };
    bowlers.push(found);
  }
  return found;
}

export function createInitialInnings(
  innings: 1 | 2,
  batting: TeamLineup,
  bowling: TeamLineup,
): InningsState {
  const strikerName = batting.batters[0];
  const nonStrikerName = batting.batters[1];
  const bowlerName = bowling.bowlers[0];
  const batters: BatterStat[] = [];
  const bowlers: BowlerStat[] = [];
  getOrCreateBatter(batters, strikerName);
  getOrCreateBatter(batters, nonStrikerName);
  getOrCreateBowler(bowlers, bowlerName);

  return {
    innings,
    battingTeam: batting.name,
    battingTeamShort: batting.shortName,
    bowlingTeam: bowling.name,
    bowlingTeamShort: bowling.shortName,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    currentOverDeliveries: 0,
    currentOverRuns: 0,
    strikerName,
    nonStrikerName,
    nextBatterIndex: 2,
    currentBowlerName: bowlerName,
    lastBowlerName: null,
    batters,
    bowlers,
    recentBalls: [],
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
    completed: false,
  };
}

export function createInitialMatchState(
  teamA: TeamLineup,
  teamB: TeamLineup,
  oversPerInnings: number,
): MatchEngineState {
  return {
    oversPerInnings,
    teamA,
    teamB,
    status: "live",
    currentInnings: 1,
    target: null,
    resultText: null,
    innings1: createInitialInnings(1, teamA, teamB),
    innings2: null,
  };
}

function getActiveInnings(state: MatchEngineState): InningsState {
  return state.currentInnings === 2 && state.innings2 ? state.innings2 : state.innings1;
}

function buildScoreSnapshot(state: MatchEngineState): ScoreSnapshot {
  const inn = getActiveInnings(state);
  const runRate = computeRunRate(inn.runs, inn.legalBalls);
  const totalBalls = state.oversPerInnings * 6;
  const remainingBalls = Math.max(0, totalBalls - inn.legalBalls);
  const requiredRuns =
    inn.innings === 2 && state.target !== null
      ? Math.max(0, state.target - inn.runs)
      : null;
  const requiredRunRate =
    requiredRuns !== null && remainingBalls > 0
      ? Number(((requiredRuns * 6) / remainingBalls).toFixed(2))
      : null;

  const striker = inn.batters.find((b) => b.name === inn.strikerName) ?? null;
  const nonStriker = inn.batters.find((b) => b.name === inn.nonStrikerName) ?? null;
  const bowler = inn.bowlers.find((b) => b.name === inn.currentBowlerName) ?? null;

  const currentOverNumber = Math.min(
    state.oversPerInnings,
    getCurrentOverNumber(inn.legalBalls),
  );

  return {
    innings: inn.innings,
    battingTeam: inn.battingTeam,
    battingTeamShort: inn.battingTeamShort,
    bowlingTeam: inn.bowlingTeam,
    bowlingTeamShort: inn.bowlingTeamShort,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    overs: formatOvers(inn.legalBalls),
    runRate,
    target: state.target,
    requiredRuns,
    requiredRunRate,
    currentOverNumber,
    currentOverDeliveries: inn.currentOverDeliveries,
    currentOverRuns: inn.currentOverRuns,
    striker: striker ? { ...striker } : null,
    nonStriker: nonStriker ? { ...nonStriker } : null,
    bowler: bowler ? { ...bowler } : null,
    recentBalls: [...inn.recentBalls],
    status: state.status,
    resultText: state.resultText,
    firstInningsScore:
      state.innings1.completed || state.currentInnings === 2
        ? {
            team: state.innings1.battingTeam,
            teamShort: state.innings1.battingTeamShort,
            runs: state.innings1.runs,
            wickets: state.innings1.wickets,
            overs: formatOvers(state.innings1.legalBalls),
          }
        : null,
  };
}

export function getScoreSnapshot(state: MatchEngineState): ScoreSnapshot {
  return buildScoreSnapshot(state);
}

function chooseNextBowler(
  bowlingTeam: TeamLineup,
  currentBowlerName: string,
  overIndexCompleted: number,
): string {
  const candidates = bowlingTeam.bowlers;
  if (candidates.length === 1) return candidates[0];
  const preferred = candidates[overIndexCompleted % candidates.length];
  if (preferred !== currentBowlerName) return preferred;
  return candidates[(overIndexCompleted + 1) % candidates.length];
}

function formatDismissal(wicketType: WicketType, bowlerName: string): string {
  switch (wicketType) {
    case "bowled":
      return `b ${bowlerName}`;
    case "caught":
      return `c & b ${bowlerName}`;
    case "lbw":
      return `lbw b ${bowlerName}`;
    case "stumped":
      return `st b ${bowlerName}`;
    case "hit_wicket":
      return `hit wkt b ${bowlerName}`;
    case "run_out":
      return "run out";
  }
}

export function applyDelivery(
  currentState: MatchEngineState,
  input: DeliveryInput,
): AppliedDeliveryResult {
  const nextState: MatchEngineState = structuredClone(currentState);

  // Transition automatically from innings_break to live innings 2 on first delivery
  if (nextState.status === "innings_break" && nextState.currentInnings === 1) {
    nextState.currentInnings = 2;
    nextState.innings2 = createInitialInnings(2, nextState.teamB, nextState.teamA);
    nextState.status = "live";
  }

  if (nextState.status === "completed") {
    throw new Error("Cannot apply delivery to a completed match");
  }

  const inn = getActiveInnings(nextState);
  const battingLineup = inn.innings === 1 ? nextState.teamA : nextState.teamB;
  const bowlingLineup = inn.innings === 1 ? nextState.teamB : nextState.teamA;

  const extrasType: ExtrasType | null = input.extrasType ?? null;
  let extrasRuns = Math.max(0, Math.floor(input.extrasRuns ?? 0));
  let runsBat = Math.max(0, Math.floor(input.runsBat));

  // Normalize Laws of Cricket extras invariants
  if (extrasType === "wd") {
    extrasRuns = Math.max(1, extrasRuns);
    runsBat = 0; // bat runs cannot be scored off a wide
  } else if (extrasType === "nb") {
    extrasRuns = Math.max(1, extrasRuns);
  } else if (extrasType === "b" || extrasType === "lb") {
    extrasRuns = Math.max(1, extrasRuns);
    runsBat = 0;
  } else {
    extrasRuns = 0;
  }

  const isLegal = isLegalDelivery(extrasType);
  const totalRuns = runsBat + extrasRuns;
  const isWicket = Boolean(input.isWicket);
  const wicketType: WicketType | null = isWicket
    ? input.wicketType ?? "caught"
    : null;

  // Over number BEFORE updating legalBalls (1-indexed IPL convention)
  const overNumber = getCurrentOverNumber(inn.legalBalls);
  const batterBefore = inn.strikerName;
  const nonStrikerBefore = inn.nonStrikerName;
  const bowlerBefore = inn.currentBowlerName;

  const batterStat = getOrCreateBatter(inn.batters, batterBefore);
  const bowlerStat = getOrCreateBowler(inn.bowlers, bowlerBefore);

  // Update team totals
  inn.runs += totalRuns;
  inn.currentOverDeliveries += 1;
  inn.currentOverRuns += totalRuns;

  if (extrasType === "wd") {
    inn.extras.wides += extrasRuns;
    inn.extras.total += extrasRuns;
    bowlerStat.wides += 1;
    bowlerStat.runsConceded += extrasRuns;
  } else if (extrasType === "nb") {
    inn.extras.noBalls += extrasRuns;
    inn.extras.total += extrasRuns;
    bowlerStat.noBalls += 1;
    bowlerStat.runsConceded += extrasRuns + runsBat;
  } else if (extrasType === "b") {
    inn.extras.byes += extrasRuns;
    inn.extras.total += extrasRuns;
  } else if (extrasType === "lb") {
    inn.extras.legByes += extrasRuns;
    inn.extras.total += extrasRuns;
  } else {
    bowlerStat.runsConceded += runsBat;
  }

  // Batter stats (wide does not count as ball faced)
  if (extrasType !== "wd") {
    batterStat.balls += 1;
    batterStat.runs += runsBat;
    if (runsBat === 4) batterStat.fours += 1;
    if (runsBat === 6) batterStat.sixes += 1;
  }

  // Legal ball advancement
  if (isLegal) {
    inn.legalBalls += 1;
    bowlerStat.legalBalls += 1;
  }

  const ballInOver = isLegal
    ? inn.legalBalls % 6 === 0
      ? 6
      : inn.legalBalls % 6
    : inn.legalBalls % 6;
  const overLabel = isLegal
    ? formatOvers(inn.legalBalls)
    : `${overNumber - 1}.${inn.legalBalls % 6}`;

  // Wicket handling
  let dismissedBatter: string | null = null;
  if (isWicket && wicketType) {
    inn.wickets += 1;
    const role = input.dismissedRole ?? "striker";
    dismissedBatter = role === "non_striker" ? nonStrikerBefore : batterBefore;
    const outStat = getOrCreateBatter(inn.batters, dismissedBatter);
    outStat.isOut = true;
    outStat.dismissal = formatDismissal(wicketType, bowlerBefore);

    if (wicketType !== "run_out") {
      bowlerStat.wickets += 1;
    }

    if (inn.wickets < 10 && inn.nextBatterIndex < battingLineup.batters.length) {
      const incoming = battingLineup.batters[inn.nextBatterIndex++];
      getOrCreateBatter(inn.batters, incoming);
      if (role === "non_striker") {
        inn.nonStrikerName = incoming;
      } else {
        inn.strikerName = incoming;
      }
    }
  }

  // Strike rotation from runs completed
  let runningRuns = runsBat;
  if (extrasType === "b" || extrasType === "lb") runningRuns = extrasRuns;
  if (extrasType === "wd") runningRuns = Math.max(0, extrasRuns - 1);
  if (runningRuns % 2 === 1) {
    const tmp = inn.strikerName;
    inn.strikerName = inn.nonStrikerName;
    inn.nonStrikerName = tmp;
  }

  const shortBadge = formatBallBadge(runsBat, extrasType, extrasRuns, isWicket);
  inn.recentBalls.push(shortBadge);
  if (inn.recentBalls.length > 12) {
    inn.recentBalls.shift();
  }

  // Check innings/match end conditions
  const maxLegalBalls = nextState.oversPerInnings * 6;
  const allOut = inn.wickets >= 10 || inn.wickets >= battingLineup.batters.length - 1;
  const oversFinished = inn.legalBalls >= maxLegalBalls;
  const targetChased =
    inn.innings === 2 && nextState.target !== null && inn.runs >= nextState.target;
  const inningsCompleted = allOut || oversFinished || targetChased;

  // Check over completion
  const regularOverDone = isLegal && inn.legalBalls > 0 && inn.legalBalls % 6 === 0;
  const overCompleted = regularOverDone || inningsCompleted;
  const overCompletedRuns = overCompleted ? inn.currentOverRuns : null;

  if (regularOverDone && !inningsCompleted) {
    // End of over strike swap & bowler change
    const tmp = inn.strikerName;
    inn.strikerName = inn.nonStrikerName;
    inn.nonStrikerName = tmp;

    const completedOverIndex = Math.floor(inn.legalBalls / 6);
    inn.lastBowlerName = bowlerBefore;
    inn.currentBowlerName = chooseNextBowler(
      bowlingLineup,
      bowlerBefore,
      completedOverIndex,
    );
    getOrCreateBowler(inn.bowlers, inn.currentBowlerName);
    inn.currentOverDeliveries = 0;
    inn.currentOverRuns = 0;
  }

  let matchCompleted = false;
  if (inningsCompleted) {
    inn.completed = true;
    if (inn.innings === 1) {
      nextState.target = inn.runs + 1;
      nextState.status = "innings_break";
    } else {
      matchCompleted = true;
      nextState.status = "completed";
      const target = nextState.target ?? nextState.innings1.runs + 1;
      if (inn.runs >= target) {
        const wktsLeft = Math.max(0, battingLineup.batters.length - 1 - inn.wickets);
        nextState.resultText = `${inn.battingTeamShort} won by ${wktsLeft} ${wktsLeft === 1 ? "wicket" : "wickets"}`;
      } else if (inn.runs === nextState.innings1.runs) {
        nextState.resultText = "Match tied";
      } else {
        const runMargin = nextState.innings1.runs - inn.runs;
        nextState.resultText = `${nextState.innings1.battingTeamShort} won by ${runMargin} ${runMargin === 1 ? "run" : "runs"}`;
      }
    }
  }

  return {
    nextState,
    innings: inn.innings,
    overNumber,
    ballInOver,
    overLabel,
    shortBadge,
    isLegal,
    batter: batterBefore,
    nonStriker: nonStrikerBefore,
    bowler: bowlerBefore,
    runsBat,
    extrasType,
    extrasRuns,
    totalRuns,
    isWicket,
    wicketType,
    dismissedBatter,
    overCompleted,
    overCompletedRuns,
    inningsCompleted,
    matchCompleted,
    snapshot: buildScoreSnapshot(nextState),
  };
}
