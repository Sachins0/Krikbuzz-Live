import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInitialMatchState, type TeamLineup } from "@krikbuzz/shared";
import { getConfig, type AppConfig } from "../config.js";
import { hashPassword } from "../auth/crypto.js";
import { createPool, type DbPool } from "./pool.js";
import { runMigrations } from "./migrate.js";

export const DEMO_TEAM_A: TeamLineup = {
  name: "Mumbai Strikers",
  shortName: "MST",
  batters: [
    "A. Sharma",
    "R. Sharma",
    "S. Yadav",
    "T. Varma",
    "H. Pandya",
    "I. Kishan",
    "N. Dhir",
    "M. Santner",
    "D. Chahar",
    "J. Bumrah",
    "T. Boult",
  ],
  bowlers: ["D. Chahar", "J. Bumrah", "T. Boult", "H. Pandya", "M. Santner"],
};

export const DEMO_TEAM_B: TeamLineup = {
  name: "Bengaluru Royals",
  shortName: "BRY",
  batters: [
    "V. Kohli",
    "P. Salt",
    "R. Patidar",
    "L. Livingstone",
    "J. Sharma",
    "T. David",
    "K. Pandya",
    "B. Kumar",
    "J. Hazlewood",
    "Y. Dayal",
    "S. Sharma",
  ],
  bowlers: ["B. Kumar", "J. Hazlewood", "Y. Dayal", "K. Pandya", "L. Livingstone"],
};

export async function seedDatabase(
  pool: DbPool,
  config: Pick<AppConfig, "DEMO_OVERS_PER_INNINGS" | "ADMIN_EMAIL" | "ADMIN_PASSWORD" | "ADMIN_NAME">,
): Promise<void> {
  // Always ensure the `demo` match exists without clobbering live state
  const existing = await pool.query<{ id: string }>("SELECT id FROM matches WHERE id = 'demo'");
  if (existing.rows.length === 0) {
    const initialState = createInitialMatchState(
      DEMO_TEAM_A,
      DEMO_TEAM_B,
      config.DEMO_OVERS_PER_INNINGS,
    );
    await pool.query(
      `INSERT INTO matches (
        id, title, short_title, team_a, team_b, team_a_short, team_b_short,
        venue, overs_per_innings, status, current_cycle, current_innings,
        next_seq, is_demo, loop_forever, toss_summary, state_json
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'live',1,1,1,true,true,$10,$11::jsonb)
      ON CONFLICT (id) DO NOTHING`,
      [
        "demo",
        "Mumbai Strikers vs Bengaluru Royals",
        "MST vs BRY",
        DEMO_TEAM_A.name,
        DEMO_TEAM_B.name,
        DEMO_TEAM_A.shortName,
        DEMO_TEAM_B.shortName,
        "Wankhede Stadium, Mumbai",
        config.DEMO_OVERS_PER_INNINGS,
        "MST won the toss and elected to bat first",
        JSON.stringify(initialState),
      ],
    );
  }

  // Optional admin account provisioned via environment variables (never hardcoded password)
  if (config.ADMIN_EMAIL && config.ADMIN_PASSWORD) {
    const email = config.ADMIN_EMAIL.trim().toLowerCase();
    const passwordHash = await hashPassword(config.ADMIN_PASSWORD);
    await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, 'admin')
       ON CONFLICT (email) DO UPDATE SET
         password_hash = EXCLUDED.password_hash,
         name = EXCLUDED.name,
         role = 'admin'`,
      [email, passwordHash, config.ADMIN_NAME || "Match Referee"],
    );
  }
}

// CLI execution: npm run seed
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cfg = getConfig();
  const pool = createPool(cfg);
  runMigrations(pool)
    .then(() => seedDatabase(pool, cfg))
    .then(() => {
      console.log("Seed completed: demo match ensured" + (cfg.ADMIN_EMAIL && cfg.ADMIN_PASSWORD ? " + admin user ensured" : ""));
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
