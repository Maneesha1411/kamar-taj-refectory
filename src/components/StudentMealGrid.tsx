"use client";

import { useEffect, useState } from "react";
import type { StudentMealSlot } from "@/lib/bookings";

interface StudentMealGridProps {
  initialMeals: StudentMealSlot[];
  initialNowMs: number;
}

const MEAL_COLUMNS = ["BREAKFAST", "LUNCH", "DINNER"] as const;

const MEAL_LABELS: Record<(typeof MEAL_COLUMNS)[number], string> = {
  BREAKFAST: "Breakfast",
  LUNCH: "Lunch",
  DINNER: "Dinner",
};

// Formats a YYYY-MM-DD date string for display in Asia/Kolkata.
function formatDayLabel(dateIso: string): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(date);
}

// Formats a UTC ISO timestamp as a readable IST time string for display.
function formatCutoffIst(isoString: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  }).format(new Date(isoString));
}

// Formats the remaining time until cutoff into a short countdown string.
function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days > 0) {
    return `locks in ${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `locks in ${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `locks in ${minutes}m ${seconds}s`;
  }
  return `locks in ${seconds}s`;
}

// Renders a simple padlock icon shown after a meal's cutoff has passed.
function LockIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      className="h-4 w-4 text-slate-500"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M10 1a4.5 4.5 0 00-4.5 4.5V9H5a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-.5V5.5A4.5 4.5 0 0010 1zm3 8V5.5a3 3 0 10-6 0V9h6z"
        clipRule="evenodd"
      />
    </svg>
  );
}

// Renders the 7-day student meal-booking grid with live cutoff countdowns and toggle buttons.
export function StudentMealGrid({
  initialMeals,
  initialNowMs,
}: StudentMealGridProps) {
  const [meals, setMeals] = useState<StudentMealSlot[]>(initialMeals);
  const [nowMs, setNowMs] = useState<number>(initialNowMs);
  const [pendingMealId, setPendingMealId] = useState<number | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // Groups the flat list of meals by calendar date for the 7-day table rows.
  function groupMealsByDate(): Array<{
    dateIso: string;
    slots: Partial<Record<(typeof MEAL_COLUMNS)[number], StudentMealSlot>>;
  }> {
    const map = new Map<
      string,
      Partial<Record<(typeof MEAL_COLUMNS)[number], StudentMealSlot>>
    >();

    for (const meal of meals) {
      const existing = map.get(meal.dateIso) ?? {};
      existing[meal.type] = meal;
      map.set(meal.dateIso, existing);
    }

    return Array.from(map.entries()).map(([dateIso, slots]) => ({
      dateIso,
      slots,
    }));
  }

  // Calls POST /api/bookings/toggle to opt in or out of a meal before its cutoff.
  async function handleToggle(meal: StudentMealSlot): Promise<void> {
    setErrorBanner(null);
    setPendingMealId(meal.mealId);

    const nextStatus =
      meal.status === "OPTED_IN" ? "OPTED_OUT" : "OPTED_IN";

    try {
      const response = await fetch("/api/bookings/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mealId: meal.mealId,
          status: nextStatus,
        }),
      });

      const data = (await response.json()) as {
        error?: string;
        status?: "OPTED_IN" | "OPTED_OUT";
      };

      if (!response.ok) {
        setErrorBanner(data.error ?? "Could not update booking");
        return;
      }

      setMeals((previousMeals) =>
        previousMeals.map((item) =>
          item.mealId === meal.mealId
            ? { ...item, status: data.status ?? nextStatus }
            : item
        )
      );
    } catch {
      setErrorBanner("Network error while updating booking");
    } finally {
      setPendingMealId(null);
    }
  }

  const rows = groupMealsByDate();

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        No meals scheduled for the next 7 days.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {errorBanner && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {errorBanner}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
              <th className="px-4 py-3 font-semibold">Day</th>
              {MEAL_COLUMNS.map((column) => (
                <th key={column} className="px-4 py-3 font-semibold">
                  {MEAL_LABELS[column]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.map((row) => (
              <tr key={row.dateIso}>
                <td className="whitespace-nowrap px-4 py-4 font-medium text-slate-900">
                  {formatDayLabel(row.dateIso)}
                </td>
                {MEAL_COLUMNS.map((column) => {
                  const meal = row.slots[column];
                  if (!meal) {
                    return (
                      <td key={column} className="px-4 py-4 text-slate-400">
                        Not scheduled
                      </td>
                    );
                  }

                  const cutoffMs = new Date(meal.cutoffAtIso).getTime();
                  const remainingMs = cutoffMs - nowMs;
                  const isLocked = remainingMs <= 0;
                  const isOptedIn = meal.status === "OPTED_IN";
                  const isPending = pendingMealId === meal.mealId;

                  return (
                    <td key={meal.mealId} className="px-4 py-4 align-top">
                      <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                              isOptedIn
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {isOptedIn ? "Opted In" : "Opted Out"}
                          </span>
                          <span className="text-xs text-slate-500">
                            ₹{(meal.pricePaise / 100).toFixed(0)}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 text-xs text-slate-600">
                          {isLocked ? (
                            <>
                              <LockIcon />
                              <span>Locked ({formatCutoffIst(meal.cutoffAtIso)} IST)</span>
                            </>
                          ) : (
                            <span>{formatCountdown(remainingMs)}</span>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isLocked || isPending}
                          onClick={() => handleToggle(meal)}
                          className={`mt-1 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                            isLocked
                              ? "cursor-not-allowed bg-slate-100 text-slate-400"
                              : isOptedIn
                                ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                                : "bg-amber-600 text-white hover:bg-amber-700"
                          } disabled:opacity-60`}
                        >
                          {isPending
                            ? "Saving..."
                            : isLocked
                              ? "Locked"
                              : isOptedIn
                                ? "Opt Out"
                                : "Opt In"}
                        </button>
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
