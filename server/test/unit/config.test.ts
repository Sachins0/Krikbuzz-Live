import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";

describe("production AI and simulator defaults", () => {
  it("disables the simulator and LLM commentary by default in production", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      JWT_SECRET: "production-test-secret-at-least-32-chars",
      SIMULATOR_ENABLED: undefined,
      COMMENTARY_LLM_ENABLED: undefined,
    });

    expect(config.SIMULATOR_ENABLED).toBe(false);
    expect(config.COMMENTARY_LLM_ENABLED).toBe(false);
  });

  it("preserves explicit production overrides", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      JWT_SECRET: "production-test-secret-at-least-32-chars",
      SIMULATOR_ENABLED: "true",
      COMMENTARY_LLM_ENABLED: "true",
    });

    expect(config.SIMULATOR_ENABLED).toBe(true);
    expect(config.COMMENTARY_LLM_ENABLED).toBe(true);
  });
});
