import { GoogleGenAI } from "@google/genai";
import type { AppConfig } from "../config.js";

const PROVIDER_COOLDOWN_MS = 30_000;
const MAX_PROVIDER_COOLDOWN_MS = 15 * 60_000;

function nextCooldownMs(failureCount: number): number {
  return Math.min(PROVIDER_COOLDOWN_MS * 2 ** (failureCount - 1), MAX_PROVIDER_COOLDOWN_MS);
}

export interface LLMRequest {
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens?: number;
  temperature?: number;
}

export interface LLMResponse {
  text: string;
  provider: string;
}

export interface LLMProvider {
  isConfigured(): boolean;
  generateText(req: LLMRequest): Promise<LLMResponse | null>;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

function isTransientProviderFailure(error: unknown): boolean {
  const message = getErrorMessage(error);
  const name = error instanceof Error ? error.name : "";
  return (
    name === "AbortError" ||
    /429|RESOURCE_EXHAUSTED|503|UNAVAILABLE|timeout|timed out|operation was aborted/i.test(message)
  );
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`LLM timeout after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class CompositeLLMProvider implements LLMProvider {
  private readonly geminiClient: GoogleGenAI | null;
  private readonly geminiModel: string;
  private readonly groqKey: string;
  private readonly groqModel: string;
  private readonly preferredOrder: Array<"gemini" | "groq">;
  private readonly timeoutMs: number;
  private lastGeminiCooldownUntil = 0;
  private lastGroqCooldownUntil = 0;
  private geminiFailureCount = 0;
  private groqFailureCount = 0;
  private geminiInFlight = false;
  private groqInFlight = false;

  constructor(config: Pick<
    AppConfig,
    | "LLM_PROVIDER"
    | "LLM_TIMEOUT_MS"
    | "GEMINI_API_KEY"
    | "GEMINI_MODEL"
    | "GROQ_API_KEY"
    | "GROQ_MODEL"
  >) {
    this.geminiClient = config.GEMINI_API_KEY
      ? new GoogleGenAI({ apiKey: config.GEMINI_API_KEY })
      : null;
    this.geminiModel = config.GEMINI_MODEL || "gemini-3.5-flash-lite";
    this.groqKey = config.GROQ_API_KEY || "";
    this.groqModel = config.GROQ_MODEL || "openai/gpt-oss-20b";
    this.timeoutMs = config.LLM_TIMEOUT_MS || 5000;

    if (config.LLM_PROVIDER === "gemini") {
      this.preferredOrder = ["gemini"];
    } else if (config.LLM_PROVIDER === "groq") {
      this.preferredOrder = ["groq"];
    } else {
      this.preferredOrder = ["gemini", "groq"];
    }
  }

  isConfigured(): boolean {
    return this.preferredOrder.some((p) =>
      p === "gemini" ? Boolean(this.geminiClient) : Boolean(this.groqKey),
    );
  }

  async generateText(req: LLMRequest): Promise<LLMResponse | null> {
    if (!this.isConfigured()) return null;

    for (const provider of this.preferredOrder) {
      const now = Date.now();
      if (
        provider === "gemini" &&
        this.geminiClient &&
        !this.geminiInFlight &&
        now >= this.lastGeminiCooldownUntil
      ) {
        this.geminiInFlight = true;
        try {
          const text = await this.callGemini(req);
          this.geminiFailureCount = 0;
          this.lastGeminiCooldownUntil = 0;
          if (text) return { text, provider: `gemini:${this.geminiModel}` };
        } catch (err) {
          const msg = getErrorMessage(err);
          if (isTransientProviderFailure(err)) {
            this.geminiFailureCount = Math.min(this.geminiFailureCount + 1, 10);
            this.lastGeminiCooldownUntil =
              Date.now() + nextCooldownMs(this.geminiFailureCount);
          }
          console.warn("[ai] Gemini call failed, trying next provider:", msg.slice(0, 160));
        } finally {
          this.geminiInFlight = false;
        }
      }

      if (
        provider === "groq" &&
        this.groqKey &&
        !this.groqInFlight &&
        now >= this.lastGroqCooldownUntil
      ) {
        this.groqInFlight = true;
        try {
          const text = await this.callGroq(req);
          this.groqFailureCount = 0;
          this.lastGroqCooldownUntil = 0;
          if (text) return { text, provider: `groq:${this.groqModel}` };
        } catch (err) {
          const msg = getErrorMessage(err);
          if (isTransientProviderFailure(err)) {
            this.groqFailureCount = Math.min(this.groqFailureCount + 1, 10);
            this.lastGroqCooldownUntil =
              Date.now() + nextCooldownMs(this.groqFailureCount);
          }
          console.warn("[ai] Groq call failed, trying next provider:", msg.slice(0, 160));
        } finally {
          this.groqInFlight = false;
        }
      }
    }

    return null;
  }

  private async callGemini(req: LLMRequest): Promise<string | null> {
    if (!this.geminiClient) return null;
    const response = await withTimeout(
      this.geminiClient.models.generateContent({
        model: this.geminiModel,
        contents: req.userPrompt,
        config: {
          systemInstruction: req.systemPrompt,
          maxOutputTokens: req.maxOutputTokens ?? 180,
          temperature: req.temperature ?? 0.3,
        },
      }),
      this.timeoutMs,
    );
    const text = response.text?.trim();
    return text || null;
  }

  private async callGroq(req: LLMRequest): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.groqKey}`,
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.groqModel,
          temperature: req.temperature ?? 0.3,
          max_tokens: req.maxOutputTokens ?? 180,
          messages: [
            { role: "system", content: req.systemPrompt },
            { role: "user", content: req.userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Groq HTTP ${res.status}: ${body.slice(0, 120)}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim();
      return text || null;
    } finally {
      clearTimeout(timer);
    }
  }
}
