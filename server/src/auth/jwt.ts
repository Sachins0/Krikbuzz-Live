import jwt, { type SignOptions } from "jsonwebtoken";
import type { Role } from "@krikbuzz/shared";

export interface JwtClaims {
  sub: string;
  email: string;
  name: string;
  role: Role;
}

export function signAuthToken(
  claims: JwtClaims,
  secret: string,
  expiresIn: string = "24h",
): string {
  const options: SignOptions = {
    algorithm: "HS256",
    expiresIn: expiresIn as SignOptions["expiresIn"],
  };
  return jwt.sign(claims, secret, options);
}

export function verifyAuthToken(token: string, secret: string): JwtClaims {
  const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
  if (typeof decoded !== "object" || decoded === null) {
    throw new Error("Invalid token payload");
  }
  const { sub, email, name, role } = decoded as Record<string, unknown>;
  if (
    typeof sub !== "string" ||
    typeof email !== "string" ||
    typeof name !== "string" ||
    (role !== "fan" && role !== "admin")
  ) {
    throw new Error("Malformed token claims");
  }
  return { sub, email, name, role };
}
