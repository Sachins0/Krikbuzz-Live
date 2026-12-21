import { describe, expect, it } from "vitest";
import {
  askSchema,
  chatPostSchema,
  loginSchema,
  predictionSchema,
  signupSchema,
  sinceQuerySchema,
} from "../src/index.js";

describe("API contract validation schemas", () => {
  it("validates signup & login payloads", () => {
    expect(
      signupSchema.parse({ email: "  FAN@Example.COM ", password: "password123", name: "Asha" }),
    ).toEqual({
      email: "fan@example.com",
      password: "password123",
      name: "Asha",
    });
    expect(signupSchema.safeParse({ email: "bad", password: "short", name: "A" }).success).toBe(
      false,
    );
    expect(loginSchema.safeParse({ email: "a@b.com", password: "x" }).success).toBe(true);
  });

  it("validates prediction buckets & 1-indexed overs", () => {
    expect(predictionSchema.safeParse({ innings: 1, over: 1, bucket: "0-5" }).success).toBe(true);
    expect(predictionSchema.safeParse({ innings: 2, over: 5, bucket: "6-10" }).success).toBe(true);
    expect(predictionSchema.safeParse({ innings: 1, over: 2, bucket: "11+" }).success).toBe(true);
    expect(predictionSchema.safeParse({ innings: 1, over: 0, bucket: "0-5" }).success).toBe(false);
    expect(predictionSchema.safeParse({ innings: 1, over: 1, bucket: "5-10" }).success).toBe(false);
    expect(predictionSchema.safeParse({ innings: 3, over: 1, bucket: "0-5" }).success).toBe(false);
  });

  it("validates chat, ask, and since query parameters", () => {
    expect(chatPostSchema.safeParse({ text: "   " }).success).toBe(false);
    expect(chatPostSchema.parse({ text: " What a six! " }).text).toBe("What a six!");
    expect(askSchema.safeParse({ question: "a" }).success).toBe(false);
    expect(sinceQuerySchema.parse(undefined)).toBe(0);
    expect(sinceQuerySchema.parse("42")).toBe(42);
    expect(sinceQuerySchema.safeParse("-1").success).toBe(false);
    expect(sinceQuerySchema.safeParse("abc").success).toBe(false);
  });
});
