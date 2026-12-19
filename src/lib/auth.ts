import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { DietaryPreference, Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export const AUTH_COOKIE_NAME = "auth_token";

export const AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production",
  maxAge: 60 * 60 * 24 * 7, // 7 days in seconds
};

export interface AuthTokenPayload {
  userId: number;
  role: Role;
}

export interface CurrentUser {
  id: number;
  name: string;
  email: string;
  role: Role;
  dietaryPreference: DietaryPreference;
}

// Reads JWT_SECRET from the environment so secrets are never hard-coded.
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is not set");
  }
  return secret;
}

// Hashes a plain-text password using bcrypt before storing it in the database.
export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, 10);
}

// Verifies a plain-text password against a stored bcrypt hash during login.
export async function verifyPassword(
  plainPassword: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}

// Signs a 7-day JWT containing userId and role for the httpOnly session cookie.
export function signAuthToken(payload: AuthTokenPayload): string {
  return jwt.sign(payload, getJwtSecret(), {
    algorithm: "HS256",
    expiresIn: "7d",
  });
}

// Verifies a JWT string and returns its userId and role, or null if invalid or expired.
export function verifyAuthToken(token: string): AuthTokenPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ["HS256"],
    });

    if (typeof decoded !== "object" || decoded === null) {
      return null;
    }

    const { userId, role } = decoded as { userId?: unknown; role?: unknown };
    if (typeof userId !== "number" || !isValidRole(role)) {
      return null;
    }

    return { userId, role };
  } catch {
    return null;
  }
}

// Checks whether a value is one of the allowed Prisma Role enum strings.
function isValidRole(value: unknown): value is Role {
  return value === Role.STUDENT || value === Role.STAFF || value === Role.ADMIN;
}

// Reads the auth cookie and loads the authenticated user from the database, or returns null.
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }

  const payload = verifyAuthToken(token);
  if (!payload) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      dietaryPreference: true,
    },
  });

  return user;
}

// Guards an API route by ensuring the caller is logged in and has one of the allowed roles.
export async function requireRole(
  ...allowedRoles: Role[]
): Promise<
  | { user: CurrentUser; errorResponse: null }
  | { user: null; errorResponse: NextResponse }
> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      errorResponse: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    return {
      user: null,
      errorResponse: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }

  return { user, errorResponse: null };
}

// Maps each user role to its own dashboard route for post-login redirects.
export function getDashboardPathForRole(role: Role): string {
  if (role === Role.ADMIN) {
    return "/admin";
  }
  if (role === Role.STAFF) {
    return "/staff";
  }
  return "/student";
}
