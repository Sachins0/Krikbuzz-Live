import { describe, expect, it, vi } from "vitest";
import type { DbPool } from "../../src/db/pool.js";
import { verifyPassword } from "../../src/auth/crypto.js";
import { seedDatabase } from "../../src/db/seed.js";

describe("admin account seeding", () => {
  it("refreshes the existing admin password from configured credentials", async () => {
    const calls: Array<{ sql: string; values?: unknown[] }> = [];
    const pool = {
      query: vi.fn(async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values });
        return { rows: [] };
      }),
    } as unknown as DbPool;

    await seedDatabase(pool, {
      DEMO_OVERS_PER_INNINGS: 5,
      ADMIN_EMAIL: "admin@example.test",
      ADMIN_PASSWORD: "new-admin-password",
      ADMIN_NAME: "Match Referee",
    });

    const adminUpsert = calls.find(({ sql }) => sql.includes("INSERT INTO users"));
    expect(adminUpsert).toBeDefined();
    expect(adminUpsert?.sql).toContain("password_hash = EXCLUDED.password_hash");
    expect(adminUpsert?.sql).toContain("role = 'admin'");
    expect(await verifyPassword("new-admin-password", String(adminUpsert?.values?.[1]))).toBe(true);
  });
});
