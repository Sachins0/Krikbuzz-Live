import { afterEach, describe, expect, it, vi } from "vitest";

const { generateContent } = vi.hoisted(() => ({
  generateContent: vi.fn(),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));

import { CompositeLLMProvider } from "../../src/ai/provider.js";

const request = {
  systemPrompt: "system",
  userPrompt: "user",
};

function makeProvider(provider: "gemini" | "groq") {
  return new CompositeLLMProvider({
    LLM_PROVIDER: provider,
    LLM_TIMEOUT_MS: 500,
    GEMINI_API_KEY: "test-key",
    GEMINI_MODEL: "test-model",
    GROQ_API_KEY: "test-key",
    GROQ_MODEL: "test-model",
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  generateContent.mockReset();
});

describe("CompositeLLMProvider transient failure cooldowns", () => {
  it("does not retry Gemini on every request after a timeout", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    generateContent.mockReturnValue(new Promise(() => {}));
    const provider = makeProvider("gemini");

    const firstRequest = provider.generateText(request);
    await vi.advanceTimersByTimeAsync(500);
    await expect(firstRequest).resolves.toBeNull();
    await expect(provider.generateText(request)).resolves.toBeNull();

    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("does not start concurrent Gemini requests while one is in flight", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    generateContent.mockReturnValue(new Promise(() => {}));
    const provider = makeProvider("gemini");

    const firstRequest = provider.generateText(request);
    await expect(provider.generateText(request)).resolves.toBeNull();
    expect(generateContent).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(500);
    await expect(firstRequest).resolves.toBeNull();
  });

  it("does not retry Groq on every request after an abort", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn().mockRejectedValue(
      new DOMException("This operation was aborted", "AbortError"),
    );
    vi.stubGlobal("fetch", fetchMock);
    const provider = makeProvider("groq");

    await expect(provider.generateText(request)).resolves.toBeNull();
    await expect(provider.generateText(request)).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("increases the cooldown after repeated rate-limit failures", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn().mockRejectedValue(new Error("Groq HTTP 429: rate limit reached"));
    vi.stubGlobal("fetch", fetchMock);
    const provider = makeProvider("groq");

    await provider.generateText(request);
    await vi.advanceTimersByTimeAsync(30_000);
    await provider.generateText(request);

    await vi.advanceTimersByTimeAsync(59_999);
    await provider.generateText(request);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1);
    await provider.generateText(request);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
