import { NextResponse } from "next/server";
import { BookingStatus, MealState, Role } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { generateQrToken, getQrWindow, QR_WINDOW_MS } from "@/lib/qr";

// Returns a fresh rotating QR token for the student's currently serving OPTED_IN meal.
export async function GET(): Promise<NextResponse> {
  const { user, errorResponse } = await requireRole(Role.STUDENT);
  if (errorResponse) {
    return errorResponse;
  }

  try {
    const booking = await prisma.booking.findFirst({
      where: {
        userId: user.id,
        status: BookingStatus.OPTED_IN,
        meal: {
          state: MealState.SERVING,
        },
      },
      include: {
        meal: {
          select: {
            id: true,
            date: true,
            type: true,
            serveEndAt: true,
          },
        },
      },
      orderBy: {
        meal: {
          serveStartAt: "asc",
        },
      },
    });

    if (!booking) {
      return NextResponse.json(
        { error: "No active serving meal with an opted-in booking right now." },
        { status: 404 }
      );
    }

    const serverNowMs = Date.now();
    const currentWindow = getQrWindow(serverNowMs);
    const expiresAtMs = (currentWindow + 1) * QR_WINDOW_MS;
    const token = generateQrToken(user.id, booking.mealId, serverNowMs);

    return NextResponse.json({
      token,
      mealId: booking.mealId,
      mealType: booking.meal.type,
      mealDateIso: booking.meal.date.toISOString().slice(0, 10),
      serveEndAtIso: booking.meal.serveEndAt.toISOString(),
      serverNowMs,
      expiresAtMs,
      windowMs: QR_WINDOW_MS,
    });
  } catch (error) {
    console.error("Failed to generate current QR token:", error);
    return NextResponse.json(
      { error: "Failed to generate QR code" },
      { status: 500 }
    );
  }
}
