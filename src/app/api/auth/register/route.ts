import { NextResponse } from "next/server";
import { z } from "zod";
import { DietaryPreference, Role } from "@/generated/prisma/client";
import {
  AUTH_COOKIE_NAME,
  AUTH_COOKIE_OPTIONS,
  getDashboardPathForRole,
  hashPassword,
  signAuthToken,
} from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  email: z.string().trim().toLowerCase().email("Please enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128),
  dietaryPreference: z
    .enum([DietaryPreference.VEG, DietaryPreference.NON_VEG, DietaryPreference.JAIN])
    .optional()
    .default(DietaryPreference.VEG),
});

// Registers a new student account, hashes their password, and sets the session cookie.
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await request.json();
    const parsed = registerSchema.safeParse(body);

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "Invalid registration input";
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const { name, email, password, dietaryPreference } = parsed.data;

    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existingUser) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 }
      );
    }

    const passwordHash = await hashPassword(password);

    // Self-registration always assigns STUDENT so callers cannot escalate their role.
    const user = await prisma.user.create({
      data: {
        name,
        email,
        passwordHash,
        role: Role.STUDENT,
        dietaryPreference,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        dietaryPreference: true,
      },
    });

    const token = signAuthToken({ userId: user.id, role: user.role });
    const response = NextResponse.json(
      {
        user,
        redirectTo: getDashboardPathForRole(user.role),
      },
      { status: 201 }
    );

    response.cookies.set(AUTH_COOKIE_NAME, token, AUTH_COOKIE_OPTIONS);
    return response;
  } catch (error) {
    console.error("Registration failed:", error);
    return NextResponse.json({ error: "Registration failed" }, { status: 500 });
  }
}
