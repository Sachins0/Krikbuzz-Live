import type { AIMode, BallDTO } from "@krikbuzz/shared";
import type { LLMProvider } from "./provider.js";

export interface CommentaryResult {
  commentary: string;
  mode: AIMode;
}

const SYSTEM_PROMPT = `You are a concise, lively live cricket commentator.
Write EXACTLY ONE punchy sentence (max 22 words) describing ONLY the delivery JSON provided.
Strict rules:
- Use ONLY facts explicitly present in the JSON (batter, bowler, runsBat, extrasType, extrasRuns, isWicket, wicketType, dismissedBatter, score, overs).
- NEVER invent shot names, fielding positions, speeds, stadium weather, crowd reactions, records, or career stats.
- No markdown, no quotes, no prefixes like "Commentary:".`;

export function buildFallbackCommentary(ball: BallDTO): string {
  const score = `${ball.scorecard.battingTeamShort} ${ball.scorecard.runs}/${ball.scorecard.wickets} (${ball.label})`;
  if (ball.isWicket) {
    const how = (ball.wicketType ?? "out").replace("_", " ");
    return `WICKET! ${ball.bowler} strikes — ${ball.dismissedBatter ?? ball.batter} is ${how}. ${score}.`;
  }
  if (ball.extrasType === "wd") {
    return `${ball.bowler} bowls a wide (+${ball.extrasRuns} extra${ball.extrasRuns > 1 ? "s" : ""}). ${score}.`;
  }
  if (ball.extrasType === "nb") {
    return `No-ball by ${ball.bowler}! ${ball.runsBat > 0 ? `${ball.batter} adds ${ball.runsBat} off the bat.` : `${ball.totalRuns} total runs.`} ${score}.`;
  }
  if (ball.extrasType === "b") {
    return `${ball.extrasRuns} bye${ball.extrasRuns > 1 ? "s" : ""} taken past the keeper. ${score}.`;
  }
  if (ball.extrasType === "lb") {
    return `${ball.extrasRuns} leg-bye${ball.extrasRuns > 1 ? "s" : ""} added to the total. ${score}.`;
  }
  if (ball.runsBat === 6) {
    return `SIX! ${ball.batter} sends ${ball.bowler} over the rope for 6. ${score}.`;
  }
  if (ball.runsBat === 4) {
    return `FOUR! ${ball.batter} finds the boundary off ${ball.bowler}. ${score}.`;
  }
  if (ball.runsBat === 0) {
    return `Dot ball from ${ball.bowler} to ${ball.batter}, no run. ${score}.`;
  }
  return `${ball.batter} takes ${ball.runsBat} run${ball.runsBat > 1 ? "s" : ""} off ${ball.bowler}. ${score}.`;
}

function sanitizeOneLine(text: string): string {
  const cleaned = text
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/^(commentary\s*:|line\s*:)/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0] ?? cleaned;
  return firstSentence.slice(0, 200);
}

export async function generateBallCommentary(
  ball: BallDTO,
  llm: LLMProvider,
  enabled: boolean = true,
): Promise<CommentaryResult> {
  if (!enabled || !llm.isConfigured()) {
    return { commentary: buildFallbackCommentary(ball), mode: "fallback" };
  }

  const factPayload = {
    overLabel: ball.label,
    batter: ball.batter,
    bowler: ball.bowler,
    runsBat: ball.runsBat,
    extrasType: ball.extrasType,
    extrasRuns: ball.extrasRuns,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedBatter: ball.dismissedBatter,
    score: `${ball.scorecard.runs}/${ball.scorecard.wickets}`,
    team: ball.scorecard.battingTeamShort,
    overs: ball.scorecard.overs,
  };

  try {
    const res = await llm.generateText({
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: JSON.stringify(factPayload),
      maxOutputTokens: 160,
      temperature: 0.35,
    });
    if (res?.text) {
      const line = sanitizeOneLine(res.text);
      if (line.length >= 8) {
        return { commentary: line, mode: "llm" };
      }
    }
  } catch {
    // Fall through to deterministic grounded fallback
  }

  return { commentary: buildFallbackCommentary(ball), mode: "fallback" };
}
