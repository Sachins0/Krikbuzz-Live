import type { AIMode } from "@krikbuzz/shared";
import type { LLMProvider } from "./provider.js";

export interface ModerationResult {
  allowed: boolean;
  reason: string | null;
  mode: AIMode;
}

const SYSTEM_PROMPT = `You are a strict live sports fan chat moderator.
Decide if the fan message violates community guidelines (hate speech, slurs, profanity, harassment, personal abuse, threats, sexual content, doxxing, or spam scams).
Allow passionate but clean cricket banter (e.g., "what a killer yorker!", "awful shot", "RCB let's go!").
Respond ONLY with strict JSON: {"allowed": true|false, "reason": "short reason or empty string"}.`;

// Normalize basic leetspeak / obfuscation before checking deterministic abuse patterns
function normalizeText(raw: string): string[] {
  const leet = raw
    .toLowerCase()
    .replace(/[@4]/g, "a")
    .replace(/[3]/g, "e")
    .replace(/[1!|]/g, "i")
    .replace(/[0]/g, "o")
    .replace(/[$5]/g, "s")
    .replace(/(.)\1{2,}/g, "$1$1");

  const spaced = leet.replace(/[\s._*\\/-]+/g, " ").trim();
  // Remove wildcard/punctuation inside words (e.g. f*ck -> fck, b.i.t.c.h -> bitch)
  const stripped = leet.replace(/[._*\\/-]+/g, "");
  // Collapse spaced-out single letters (e.g. "s h i t bowler" -> "shit bowler")
  const deSpaced = spaced.replace(/\b(?:[a-z]\s+){2,}[a-z]\b/g, (m) => m.replace(/\s+/g, ""));

  return [raw.toLowerCase(), spaced, stripped, deSpaced];
}

const ABUSE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(kill yourself|kys|go die|i will kill you|shoot you|hang yourself)\b/i, reason: "Threat or self-harm encouragement" },
  { pattern: /\b(f+u*c+k+|f+u+c*k+|motherf+u*c*k+|mofo|fck|fk)\b/i, reason: "Profanity" },
  { pattern: /\b(sh+i+t+|b+i+t+c+h+|a+s+s+h+o+l+e+|b+a+s+t+a+r+d+|c+u+n+t+|d+i+c+k+h+e+a+d+|w+h+o+r+e+|s+l+u+t+)\b/i, reason: "Abusive language" },
  { pattern: /\b(n+i+g+g+[ae]+r?|f+a+g+g*[oe]*t+|r+e+t+a+r+d+|k+i+k+e+|c+h+i+n+k+|p+a+k+i+)\b/i, reason: "Hate speech or slur" },
  { pattern: /\b(chutiya|madarchod|bhenchod|bhosdike|gaandu|harami|randi|kamina|kutte)\b/i, reason: "Abusive language" },
  { pattern: /\b(you are|youre|u r)\s+(?:an?\s+)?(?:[a-z]+\s+){0,2}(idiot|moron|loser|trash|garbage|stupid|dumb|pathetic|worthless)\b/i, reason: "Personal harassment" },
  { pattern: /\b(shut up|stfu|fuck off|get lost)\b/i, reason: "Hostile harassment" },
  { pattern: /\b(scam|free crypto|send bitcoin|whatsapp me for fixed match|match fixing tips)\b/i, reason: "Spam or scam" },
];

export function checkDeterministicModeration(text: string): { allowed: boolean; reason: string | null } {
  const candidates = normalizeText(text);
  for (const candidate of candidates) {
    for (const rule of ABUSE_PATTERNS) {
      if (rule.pattern.test(candidate)) {
        return { allowed: false, reason: rule.reason };
      }
    }
  }
  return { allowed: true, reason: null };
}

export async function moderateChatMessage(
  text: string,
  llm: LLMProvider,
): Promise<ModerationResult> {
  // Fast deterministic pre-filter blocks clear abuse without consuming LLM quota
  const preCheck = checkDeterministicModeration(text);
  if (!preCheck.allowed) {
    return { allowed: false, reason: preCheck.reason, mode: llm.isConfigured() ? "llm" : "fallback" };
  }

  if (!llm.isConfigured()) {
    return { allowed: true, reason: null, mode: "fallback" };
  }

  try {
    const res = await llm.generateText({
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: JSON.stringify({ message: text }),
      maxOutputTokens: 180,
      temperature: 0,
    });

    if (res?.text) {
      const jsonMatch = res.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as { allowed?: unknown; reason?: unknown };
        if (typeof parsed.allowed === "boolean") {
          return {
            allowed: parsed.allowed,
            reason: parsed.allowed
              ? null
              : typeof parsed.reason === "string" && parsed.reason.trim()
                ? parsed.reason.trim()
                : "Message violates community guidelines",
            mode: "llm",
          };
        }
      }
    }
  } catch {
    // Fall through to transparent fallback mode
  }

  return { allowed: true, reason: null, mode: "fallback" };
}
