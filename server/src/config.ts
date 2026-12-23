import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load repo-root .env regardless of cwd (works when run via npm workspace)
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config();

const boolFromEnv = (defaultVal: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v === "") return defaultVal;
      return v.toLowerCase() === "true" || v === "1" || v.toLowerCase() === "yes";
    });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  CORS_ORIGINS: z.string().optional().default("http://localhost:5173,http://localhost:3000"),
  PUBLIC_BASE_URL: z.string().optional().default("http://localhost:3000"),
  SERVE_STATIC: boolFromEnv(false),

  DATABASE_URL: z.string().min(1).default("postgresql://postgres:postgres@localhost:5432/krikbuzz"),
  DATABASE_SSL: boolFromEnv(false),

  REDIS_URL: z.string().optional().default(""),

  JWT_SECRET: z
    .string()
    .min(16, "JWT_SECRET must be at least 16 characters")
    .default("dev-only-change-me-krikbuzz-secret-32chars"),
  JWT_EXPIRES_IN: z.string().default("24h"),

  ADMIN_EMAIL: z.string().optional().default(""),
  ADMIN_PASSWORD: z.string().optional().default(""),
  ADMIN_NAME: z.string().optional().default("Match Referee"),

  SIMULATOR_ENABLED: boolFromEnv(true),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(200).max(10000).default(2800),
  DEMO_OVERS_PER_INNINGS: z.coerce.number().int().min(1).max(20).default(5),

  LLM_PROVIDER: z.enum(["auto", "gemini", "groq"]).default("auto"),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().optional().default("gemini-3.5-flash-lite"),
  GROQ_API_KEY: z.string().optional().default(""),
  GROQ_MODEL: z.string().optional().default("openai/gpt-oss-20b"),
  COMMENTARY_LLM_ENABLED: boolFromEnv(true),

  VAPID_PUBLIC_KEY: z.string().optional().default(""),
  VAPID_PRIVATE_KEY: z.string().optional().default(""),
  VAPID_SUBJECT: z.string().optional().default("mailto:admin@krikbuzz.live"),
});

export type AppConfig = z.infer<typeof envSchema> & {
  corsOrigins: string[];
  useDatabaseSsl: boolean;
  pushEnabled: boolean;
};

let cachedConfig: AppConfig | null = null;

export function loadConfig(overrides: Partial<NodeJS.ProcessEnv> = {}): AppConfig {
  const raw = { ...process.env, ...overrides };
  if (raw.NODE_ENV === "production") {
    if (!raw.SIMULATOR_ENABLED) raw.SIMULATOR_ENABLED = "false";
    if (!raw.COMMENTARY_LLM_ENABLED) raw.COMMENTARY_LLM_ENABLED = "false";
  }
  const parsed = envSchema.parse(raw);

  if (
    parsed.NODE_ENV === "production" &&
    parsed.JWT_SECRET === "dev-only-change-me-krikbuzz-secret-32chars"
  ) {
    throw new Error("JWT_SECRET must be explicitly set in production");
  }

  const corsOrigins = parsed.CORS_ORIGINS
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const useDatabaseSsl =
    parsed.DATABASE_SSL ||
    parsed.DATABASE_URL.includes("sslmode=require") ||
    parsed.DATABASE_URL.includes("neon.tech") ||
    parsed.DATABASE_URL.includes("supabase.co");

  const pushEnabled = Boolean(parsed.VAPID_PUBLIC_KEY && parsed.VAPID_PRIVATE_KEY);

  return {
    ...parsed,
    corsOrigins,
    useDatabaseSsl,
    pushEnabled,
  };
}

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = loadConfig();
  }
  return cachedConfig;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}
