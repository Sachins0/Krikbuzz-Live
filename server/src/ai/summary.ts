import type { AIMode, BatterStat, BowlerStat } from "@krikbuzz/shared";
import { computeRunRate, formatOvers } from "@krikbuzz/shared";
import type { LLMProvider } from "./provider.js";

export interface InningsSummaryInput {
  matchTitle: string;
  innings: 1 | 2;
  teamName: string;
  teamShort: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  extrasTotal: number;
  target: number | null;
  batters: BatterStat[];
  bowlers: BowlerStat[];
}

export interface GeneratedInningsSummary {
  summaryText: string;
  highlights: [string, string, string];
  mode: AIMode;
}

const SYSTEM_PROMPT = `You are a live cricket analyst writing an end-of-innings summary.
Respond ONLY with strict JSON:
{"summaryText": "1 concise sentence", "highlights": ["highlight 1", "highlight 2", "highlight 3"]}
Rules:
- EXACTLY 3 highlights.
- Use ONLY facts and numbers from the input JSON. Never invent stats or player names.`;

export function buildFallbackInningsSummary(input: InningsSummaryInput): GeneratedInningsSummary {
  const overs = formatOvers(input.legalBalls);
  const rr = computeRunRate(input.runs, input.legalBalls);
  const topBat = [...input.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topBowl = [...input.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0];
  const fours = input.batters.reduce((s, b) => s + b.fours, 0);
  const sixes = input.batters.reduce((s, b) => s + b.sixes, 0);

  const h1 = topBat
    ? `${topBat.name} top-scored with ${topBat.runs} off ${topBat.balls} balls (${topBat.fours}×4, ${topBat.sixes}×6).`
    : `${input.teamShort} finished at ${input.runs}/${input.wickets} in ${overs} overs.`;

  const h2 =
    topBowl && topBowl.wickets > 0
      ? `${topBowl.name} led the attack with ${topBowl.wickets}/${topBowl.runsConceded} in ${formatOvers(topBowl.legalBalls)} overs.`
      : `Disciplined bowling kept extras to ${input.extrasTotal} across ${overs} overs.`;

  const h3 =
    input.innings === 1
      ? `${input.teamShort} hit ${fours} fours and ${sixes} sixes (RR ${rr}), setting a target of ${input.runs + 1}.`
      : `${input.teamShort} struck ${fours} fours and ${sixes} sixes at a run rate of ${rr} in the chase.`;

  const summaryText =
    input.innings === 1
      ? `${input.teamName} posted ${input.runs}/${input.wickets} in ${overs} overs (RR ${rr}), setting a target of ${input.runs + 1}.`
      : `${input.teamName} ended their chase on ${input.runs}/${input.wickets} in ${overs} overs (RR ${rr}).`;

  return { summaryText, highlights: [h1, h2, h3], mode: "fallback" };
}

export async function generateInningsSummary(
  input: InningsSummaryInput,
  llm: LLMProvider,
): Promise<GeneratedInningsSummary> {
  if (!llm.isConfigured()) {
    return buildFallbackInningsSummary(input);
  }

  const compactData = {
    match: input.matchTitle,
    innings: input.innings,
    team: input.teamName,
    score: `${input.runs}/${input.wickets}`,
    overs: formatOvers(input.legalBalls),
    runRate: computeRunRate(input.runs, input.legalBalls),
    targetSetOrChased: input.innings === 1 ? input.runs + 1 : input.target,
    extras: input.extrasTotal,
    topBatters: [...input.batters]
      .sort((a, b) => b.runs - a.runs)
      .slice(0, 3)
      .map((b) => ({ name: b.name, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes })),
    topBowlers: [...input.bowlers]
      .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
      .slice(0, 3)
      .map((bw) => ({
        name: bw.name,
        wickets: bw.wickets,
        runsConceded: bw.runsConceded,
        overs: formatOvers(bw.legalBalls),
      })),
  };

  try {
    const res = await llm.generateText({
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: JSON.stringify(compactData),
      maxOutputTokens: 220,
      temperature: 0.25,
    });
    if (res?.text) {
      const jsonMatch = res.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          summaryText?: unknown;
          highlights?: unknown;
        };
        if (
          typeof parsed.summaryText === "string" &&
          parsed.summaryText.trim().length > 10 &&
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          parsed.highlights.every((h) => typeof h === "string" && h.trim().length > 5)
        ) {
          return {
            summaryText: parsed.summaryText.trim().slice(0, 300),
            highlights: [
              parsed.highlights[0].trim().slice(0, 200),
              parsed.highlights[1].trim().slice(0, 200),
              parsed.highlights[2].trim().slice(0, 200),
            ],
            mode: "llm",
          };
        }
      }
    }
  } catch {
    // Fall through cleanly
  }

  return buildFallbackInningsSummary(input);
}
