import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { randomBytes, createHash } from "crypto";
import type { User } from "@shared/schema";

const JWT_SECRET_VALUE = process.env.JWT_SECRET;
if (!JWT_SECRET_VALUE) {
  throw new Error("JWT_SECRET environment variable is required");
}
const JWT_SECRET: string = JWT_SECRET_VALUE;
const JWT_EXPIRES_IN = "7d";
const REFRESH_TOKEN_EXPIRES_IN = 30 * 24 * 60 * 60 * 1000; // 30 days
const SALT_ROUNDS = 12;

// ============================================================================
// PASSWORD UTILITIES
// ============================================================================

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// ============================================================================
// JWT UTILITIES
// ============================================================================

export interface JWTPayload {
  userId: string;
  email: string;
  workspaceId?: string;
  // users.session_epoch at issue; absent on tokens from before it existed (0).
  sessionEpoch?: number;
}

export function generateAccessToken(payload: JWTPayload & { sessionEpoch: number }): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

export function generateRefreshToken(): string {
  return randomBytes(64).toString("hex");
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function verifyAccessToken(token: string): JWTPayload | null {
  try {
    return jwt.verify(token, JWT_SECRET) as JWTPayload;
  } catch {
    return null;
  }
}

export function getRefreshTokenExpiry(): Date {
  return new Date(Date.now() + REFRESH_TOKEN_EXPIRES_IN);
}

// ============================================================================
// INVITATION TOKEN UTILITIES
// ============================================================================

export function generateInvitationToken(): string {
  return randomBytes(32).toString("hex");
}

export function getInvitationExpiry(): Date {
  return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
}

// ============================================================================
// MAGIC LINK UTILITIES
// ============================================================================

export function generateMagicLinkToken(): string {
  return randomBytes(32).toString("hex");
}

export function getMagicLinkExpiry(): Date {
  return new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
}

// ============================================================================
// SLUG UTILITIES
// ============================================================================

export function generateSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") +
    "-" +
    randomBytes(4).toString("hex")
  );
}

// ============================================================================
// USER SANITIZATION
// ============================================================================

export function sanitizeUser(user: User): Omit<User, "passwordHash"> {
  const { passwordHash, ...sanitized } = user;
  return sanitized;
}
