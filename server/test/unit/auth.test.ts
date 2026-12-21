import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../../src/auth/crypto.js";
import { signAuthToken, verifyAuthToken } from "../../src/auth/jwt.js";

describe("auth crypto & JWT", () => {
  it("hashes passwords with unique random salts and verifies safely", async () => {
    const h1 = await hashPassword("SuperSecret!123");
    const h2 = await hashPassword("SuperSecret!123");
    expect(h1).toMatch(/^scrypt:[a-f0-9]+:[a-f0-9]+$/);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword("SuperSecret!123", h1)).toBe(true);
    expect(await verifyPassword("WrongPassword", h1)).toBe(false);
    expect(await verifyPassword("SuperSecret!123", "corrupt")).toBe(false);
  });

  it("signs and verifies HS256 JWTs and rejects tampering or wrong secret", () => {
    const secret = "test-secret-key-at-least-32-chars-long";
    const token = signAuthToken(
      { sub: "user-1", email: "fan@example.com", name: "Fan", role: "fan" },
      secret,
      "1h",
    );

    const claims = verifyAuthToken(token, secret);
    expect(claims).toEqual({
      sub: "user-1",
      email: "fan@example.com",
      name: "Fan",
      role: "fan",
    });

    expect(() => verifyAuthToken(token, "wrong-secret-key-at-least-32-chars")).toThrow();
    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]}x`;
    expect(() => verifyAuthToken(tampered, secret)).toThrow();
  });

  it("rejects expired tokens", () => {
    const secret = "test-secret-key-at-least-32-chars-long";
    const expired = signAuthToken(
      { sub: "u", email: "e@x.com", name: "E", role: "admin" },
      secret,
      "-10s",
    );
    expect(() => verifyAuthToken(expired, secret)).toThrow();
  });
});
