"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";
import type { AdminDashboardData, AdminMealSummary } from "@/lib/adminDashboard";
import type { AdminLiveEvent } from "@/lib/liveEvents";

interface AdminDashboardClientProps {
  data: AdminDashboardData;
  initialNowMs: number;
}

const FORECAST_TOOLTIP =
  "Forecast = optedIn * (1 - noShowRate), where noShowRate is the average of (optedIn - redeemed) / optedIn over the last 14 CLOSED meals of the same type.";

// Formats MealType enum values like DINNER as "Dinner" for live check-in toasts.
function formatMealTypeTitle(mealType: string): string {
  return mealType.charAt(0) + mealType.slice(1).toLowerCase();
}

// Formats a UTC ISO timestamp as a readable IST date/time string.
function formatIstDateTime(isoString: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  }).format(new Date(isoString));
}

// Formats a YYYY-MM-DD date string as "25 Dec" for feedback messages.
function formatShortDayMonth(dateIso: string): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(date);
}

const MEALS_PER_PAGE = 10;

// Finds the next (dateIso, type) slot starting from todayDateIso that does not exist yet.
function findNextAvailableMealSlot(
  todayDateIso: string,
  existingMeals: AdminMealSummary[]
): {
  dateIso: string;
  type: "BREAKFAST" | "LUNCH" | "DINNER";
  cutoffIst: string;
  serveStartIst: string;
  serveEndIst: string;
  priceRupees: string;
} {
  const existingKeys = new Set(
    existingMeals.map((meal) => `${meal.dateIso}:${meal.type}`)
  );
  const baseDate = new Date(`${todayDateIso}T00:00:00.000Z`);
  const mealTypes: Array<"BREAKFAST" | "LUNCH" | "DINNER"> = [
    "BREAKFAST",
    "LUNCH",
    "DINNER",
  ];

  for (let offset = 0; offset < 30; offset++) {
    const candidate = new Date(baseDate.getTime() + offset * 86400000);
    const dateIso = candidate.toISOString().slice(0, 10);

    for (const mealType of mealTypes) {
      if (!existingKeys.has(`${dateIso}:${mealType}`)) {
        if (mealType === "BREAKFAST") {
          const prevDay = new Date(candidate.getTime() - 86400000)
            .toISOString()
            .slice(0, 10);
          return {
            dateIso,
            type: "BREAKFAST",
            cutoffIst: `${prevDay}T22:00`,
            serveStartIst: `${dateIso}T07:30`,
            serveEndIst: `${dateIso}T09:30`,
            priceRupees: "40",
          };
        }
        if (mealType === "LUNCH") {
          return {
            dateIso,
            type: "LUNCH",
            cutoffIst: `${dateIso}T09:00`,
            serveStartIst: `${dateIso}T12:30`,
            serveEndIst: `${dateIso}T14:30`,
            priceRupees: "70",
          };
        }
        return {
          dateIso,
          type: "DINNER",
          cutoffIst: `${dateIso}T15:00`,
          serveStartIst: `${dateIso}T19:30`,
          serveEndIst: `${dateIso}T21:30`,
          priceRupees: "70",
        };
      }
    }
  }

  return {
    dateIso: "",
    type: "LUNCH",
    cutoffIst: "",
    serveStartIst: "",
    serveEndIst: "",
    priceRupees: "70",
  };
}

// Formats a YYYY-MM-DD date string as "Sun, 20 Dec" for day-group headers.
function formatDayHeader(dateIso: string): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(date);
}

// Returns Tailwind badge classes for each meal state pill chip.
function getMealStateBadgeClass(state: AdminMealSummary["state"]): string {
  if (state === "OPEN") {
    return "bg-emerald-100 text-emerald-800";
  }
  if (state === "LOCKED") {
    return "bg-amber-100 text-amber-800";
  }
  if (state === "SERVING") {
    return "bg-sky-100 text-sky-800";
  }
  return "bg-slate-100 text-slate-700";
}

// Formats a UTC ISO timestamp into YYYY-MM-DDTHH:mm in Asia/Kolkata for datetime-local inputs.
function toIstDatetimeLocalValue(isoString: string): string {
  const istMs = new Date(isoString).getTime() + 330 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 16);
}

// Formats remaining milliseconds until cutoff into a compact countdown string.
function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

// Renders the admin operations dashboard: today's meals, forecasts, state trigger, and meal CRUD.
export function AdminDashboardClient({
  data,
  initialNowMs,
}: AdminDashboardClientProps) {
  const router = useRouter();
  const [nowMs, setNowMs] = useState<number>(initialNowMs);
  const [todaysMeals, setTodaysMeals] = useState<AdminMealSummary[]>(
    data.todaysMeals
  );
  const [liveConnected, setLiveConnected] = useState<boolean>(false);
  const [liveToast, setLiveToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Advance-states button feedback (kept at the top near the button).
  const [advancing, setAdvancing] = useState<boolean>(false);
  const [advanceFeedback, setAdvanceFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const initialSlot = findNextAvailableMealSlot(
    data.todayDateIso,
    data.upcomingMeals
  );

  // Create-meal form state (IST inputs) and card-local feedback.
  const [date, setDate] = useState<string>(initialSlot.dateIso);
  const [type, setType] = useState<"BREAKFAST" | "LUNCH" | "DINNER">(
    initialSlot.type
  );
  const [cutoffIst, setCutoffIst] = useState<string>(initialSlot.cutoffIst);
  const [serveStartIst, setServeStartIst] = useState<string>(
    initialSlot.serveStartIst
  );
  const [serveEndIst, setServeEndIst] = useState<string>(
    initialSlot.serveEndIst
  );
  const [priceRupees, setPriceRupees] = useState<string>(
    initialSlot.priceRupees
  );
  const [plannedPortions, setPlannedPortions] = useState<string>("0");
  const [creatingMeal, setCreatingMeal] = useState<boolean>(false);
  const [createFeedback, setCreateFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  // Inline row-edit state and row-local error message.
  const [editingRowId, setEditingRowId] = useState<number | null>(null);
  const [editDate, setEditDate] = useState<string>("");
  const [editType, setEditType] = useState<"BREAKFAST" | "LUNCH" | "DINNER">(
    "LUNCH"
  );
  const [editCutoffIst, setEditCutoffIst] = useState<string>("");
  const [editServeStartIst, setEditServeStartIst] = useState<string>("");
  const [editServeEndIst, setEditServeEndIst] = useState<string>("");
  const [editPriceRupees, setEditPriceRupees] = useState<string>("");
  const [editPlannedPortions, setEditPlannedPortions] = useState<string>("0");
  const [savingRow, setSavingRow] = useState<boolean>(false);
  const [rowEditError, setRowEditError] = useState<string | null>(null);

  // Briefly highlights a newly created or updated row in the meals table.
  const [highlightedMealId, setHighlightedMealId] = useState<number | null>(
    null
  );
  const [showAllUpcoming, setShowAllUpcoming] = useState<boolean>(false);
  const [showPastMeals, setShowPastMeals] = useState<boolean>(false);
  const [mealsPage, setMealsPage] = useState<number>(1);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setTodaysMeals(data.todaysMeals);
  }, [data.todaysMeals]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Subscribes to /api/admin/live via EventSource and auto-reconnects if closed.
  useEffect(() => {
    let eventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    // Connects to the SSE stream and attaches open, message, and error handlers.
    function connect(): void {
      if (disposed) {
        return;
      }

      const source = new EventSource("/api/admin/live");
      eventSource = source;

      source.onopen = () => {
        setLiveConnected(true);
      };

      source.onmessage = (messageEvent) => {
        try {
          const event = JSON.parse(messageEvent.data) as AdminLiveEvent;
          if (event.type === "scan") {
            setTodaysMeals((previous) =>
              previous.map((meal) =>
                meal.id === event.mealId
                  ? { ...meal, redeemedCount: meal.redeemedCount + 1 }
                  : meal
              )
            );
            setLiveToast(
              `${event.studentName} checked in – ${formatMealTypeTitle(event.mealType)}`
            );
            if (toastTimerRef.current) {
              clearTimeout(toastTimerRef.current);
            }
            toastTimerRef.current = setTimeout(() => {
              setLiveToast(null);
            }, 4000);
            return;
          }

          if (event.type === "mealState") {
            router.refresh();
          }
        } catch {
          // Ignore malformed SSE payloads.
        }
      };

      source.onerror = () => {
        setLiveConnected(false);
        if (source.readyState === EventSource.CLOSED && !disposed) {
          source.close();
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
    }

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [router]);

  // Highlights a table row for 3 seconds after a create or edit succeeds.
  function flashRowHighlight(mealId: number): void {
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    setHighlightedMealId(mealId);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMealId(null);
    }, 3000);
  }

  // Resets the Create Meal form inputs back to blank/default values after a successful create.
  function clearCreateForm(): void {
    setDate("");
    setType("LUNCH");
    setCutoffIst("");
    setServeStartIst("");
    setServeEndIst("");
    setPriceRupees("");
    setPlannedPortions("0");
  }

  // Calls POST /api/admin/advance-states to manually run the meal state machine.
  async function handleAdvanceStates(): Promise<void> {
    setAdvancing(true);
    setAdvanceFeedback(null);

    try {
      const response = await fetch("/api/admin/advance-states", {
        method: "POST",
      });
      const result = (await response.json()) as {
        error?: string;
        lockedCount?: number;
        servingCount?: number;
        closedCount?: number;
        chargesCreated?: number;
        rebatesCreated?: number;
      };

      if (!response.ok) {
        setAdvanceFeedback({
          kind: "error",
          text: result.error ?? "Failed to advance meal states",
        });
        return;
      }

      setAdvanceFeedback({
        kind: "success",
        text: `States advanced — Locked: ${result.lockedCount ?? 0}, Serving: ${result.servingCount ?? 0}, Closed: ${result.closedCount ?? 0}, Charges: ${result.chargesCreated ?? 0}, Rebates: ${result.rebatesCreated ?? 0}`,
      });
      router.refresh();
    } catch {
      setAdvanceFeedback({
        kind: "error",
        text: "Network error while advancing states",
      });
    } finally {
      setAdvancing(false);
    }
  }

  // Submits the Create Meal form and displays feedback directly below the button.
  async function handleCreateMeal(
    event: FormEvent<HTMLFormElement>
  ): Promise<void> {
    event.preventDefault();
    setCreatingMeal(true);
    setCreateFeedback(null);

    const parsedRupees = Number(priceRupees);
    const pricePaise = Math.round(parsedRupees * 100);
    if (!Number.isFinite(parsedRupees) || pricePaise <= 0) {
      setCreateFeedback({
        kind: "error",
        text: "Price must be a positive number",
      });
      setCreatingMeal(false);
      return;
    }

    const parsedPlannedPortions = Number(plannedPortions);
    if (!Number.isInteger(parsedPlannedPortions) || parsedPlannedPortions < 0) {
      setCreateFeedback({
        kind: "error",
        text: "Planned portions must be a whole number (0 or more)",
      });
      setCreatingMeal(false);
      return;
    }

    try {
      const response = await fetch("/api/admin/meals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          type,
          cutoffIst,
          serveStartIst,
          serveEndIst,
          pricePaise,
          plannedPortions: parsedPlannedPortions,
        }),
      });

      const result = (await response.json()) as {
        error?: string;
        meal?: { id: number };
      };

      if (!response.ok) {
        setCreateFeedback({
          kind: "error",
          text: result.error ?? "Failed to create meal",
        });
        return;
      }

      setCreateFeedback({
        kind: "success",
        text: `Meal created: ${formatShortDayMonth(date)} ${type}`,
      });
      clearCreateForm();
      if (result.meal?.id) {
        flashRowHighlight(result.meal.id);
      }
      router.refresh();
    } catch {
      setCreateFeedback({
        kind: "error",
        text: "Network error while creating meal",
      });
    } finally {
      setCreatingMeal(false);
    }
  }

  // Opens inline editing for a specific meal row in the table.
  function startEditingRow(meal: AdminMealSummary): void {
    setEditingRowId(meal.id);
    setEditDate(meal.dateIso);
    setEditType(meal.type);
    setEditCutoffIst(toIstDatetimeLocalValue(meal.cutoffAtIso));
    setEditServeStartIst(toIstDatetimeLocalValue(meal.serveStartAtIso));
    setEditServeEndIst(toIstDatetimeLocalValue(meal.serveEndAtIso));
    setEditPriceRupees((meal.pricePaise / 100).toString());
    setEditPlannedPortions(meal.plannedPortions.toString());
    setRowEditError(null);
  }

  // Cancels inline row editing.
  function cancelEditingRow(): void {
    setEditingRowId(null);
    setRowEditError(null);
  }

  // Saves inline edits for a meal row via PATCH /api/admin/meals/[id].
  async function handleSaveRow(mealId: number): Promise<void> {
    setSavingRow(true);
    setRowEditError(null);

    const parsedRupees = Number(editPriceRupees);
    const pricePaise = Math.round(parsedRupees * 100);
    if (!Number.isFinite(parsedRupees) || pricePaise <= 0) {
      setRowEditError("Price must be a positive number");
      setSavingRow(false);
      return;
    }

    const parsedPlannedPortions = Number(editPlannedPortions);
    if (!Number.isInteger(parsedPlannedPortions) || parsedPlannedPortions < 0) {
      setRowEditError("Planned portions must be >= 0");
      setSavingRow(false);
      return;
    }

    try {
      const response = await fetch(`/api/admin/meals/${mealId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: editDate,
          type: editType,
          cutoffIst: editCutoffIst,
          serveStartIst: editServeStartIst,
          serveEndIst: editServeEndIst,
          pricePaise,
          plannedPortions: parsedPlannedPortions,
        }),
      });

      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        setRowEditError(result.error ?? "Failed to update meal");
        return;
      }

      setEditingRowId(null);
      flashRowHighlight(mealId);
      router.refresh();
    } catch {
      setRowEditError("Network error while saving meal");
    } finally {
      setSavingRow(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Today's Meals */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold text-slate-900">
              Today&apos;s Meals ({data.todayDateIso})
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                liveConnected
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-slate-200 bg-slate-100 text-slate-500"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  liveConnected ? "bg-emerald-500" : "bg-slate-400"
                }`}
              />
              {liveConnected ? "Live" : "Reconnecting"}
            </span>
          </div>
          <button
            type="button"
            onClick={handleAdvanceStates}
            disabled={advancing}
            className="rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-50"
          >
            {advancing ? "Advancing..." : "Advance states now"}
          </button>
        </div>

        {advanceFeedback && (
          <div
            className={`rounded-lg border px-4 py-3 text-sm ${
              advanceFeedback.kind === "error"
                ? "border-red-200 bg-red-50 text-red-700"
                : "border-emerald-200 bg-emerald-50 text-emerald-800"
            }`}
          >
            {advanceFeedback.text}
          </div>
        )}

        {todaysMeals.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
            No meals scheduled for today.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {todaysMeals.map((meal) => {
              const remainingMs = new Date(meal.cutoffAtIso).getTime() - nowMs;
              return (
                <div
                  key={meal.id}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {meal.type}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800">
                      {meal.state}
                    </span>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <p className="text-xs text-slate-500">Opted In</p>
                      <p className="text-xl font-bold text-slate-900">
                        {meal.optedInCount}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Redeemed</p>
                      <p className="text-xl font-bold text-emerald-700">
                        {meal.redeemedCount}
                      </p>
                    </div>
                  </div>

                  <p className="mt-4 text-xs text-slate-600">
                    {remainingMs > 0
                      ? `Cutoff in ${formatCountdown(remainingMs)}`
                      : `Cutoff passed (${formatIstDateTime(meal.cutoffAtIso)} IST)`}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Head-Count Forecast */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-slate-900">
              Head-Count Forecast (Upcoming Meals)
            </h2>
            <span
              title={FORECAST_TOOLTIP}
              className="inline-flex h-5 w-5 cursor-help items-center justify-center rounded-full border border-slate-300 text-xs font-semibold text-slate-600"
            >
              ?
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowAllUpcoming((prev) => !prev)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {showAllUpcoming ? "Show next 3 days" : "Show all upcoming"}
          </button>
        </div>

        {(() => {
          const nonClosedMeals = data.upcomingMeals.filter(
            (meal) => meal.state !== "CLOSED"
          );
          const groupedByDate = new Map<string, AdminMealSummary[]>();
          for (const meal of nonClosedMeals) {
            const list = groupedByDate.get(meal.dateIso) ?? [];
            list.push(meal);
            groupedByDate.set(meal.dateIso, list);
          }
          const allDayGroups = Array.from(groupedByDate.entries());
          const visibleDayGroups = showAllUpcoming
            ? allDayGroups
            : allDayGroups.slice(0, 3);

          if (visibleDayGroups.length === 0) {
            return (
              <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
                No upcoming open, locked, or serving meals.
              </p>
            );
          }

          return (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                    <th className="px-4 py-3 font-semibold">Meal</th>
                    <th className="px-4 py-3 font-semibold">State</th>
                    <th className="px-4 py-3 font-semibold">Opted In</th>
                    <th className="px-4 py-3 font-semibold">No-Show Rate</th>
                    <th
                      className="px-4 py-3 font-semibold"
                      title={FORECAST_TOOLTIP}
                    >
                      Forecast (?)
                    </th>
                    <th className="px-4 py-3 font-semibold">Planned</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visibleDayGroups.flatMap(([dateIso, dayMeals]) => [
                    <tr key={`header-${dateIso}`} className="bg-slate-50/80">
                      <td
                        colSpan={6}
                        className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-600"
                      >
                        {formatDayHeader(dateIso)}
                      </td>
                    </tr>,
                    ...dayMeals.map((meal) => {
                      const rawForecast =
                        meal.optedInCount * (1 - meal.noShowRate);
                      const rowFormulaTooltip = `${meal.optedInCount} × (1 − ${(meal.noShowRate * 100).toFixed(1)}%) = ${rawForecast.toFixed(1)} → ${meal.forecastHeadcount}`;
                      const isSurplusRisk =
                        meal.plannedPortions > 0 &&
                        meal.forecastHeadcount < meal.plannedPortions * 0.85;

                      return (
                        <tr
                          key={meal.id}
                          className={isSurplusRisk ? "bg-amber-50/70" : ""}
                        >
                          <td className="px-4 py-3 font-medium text-slate-900">
                            {meal.type}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${getMealStateBadgeClass(meal.state)}`}
                            >
                              {meal.state}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-900">
                            {meal.optedInCount}
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {meal.hasHistory
                              ? `${(meal.noShowRate * 100).toFixed(1)}%`
                              : "no history yet"}
                          </td>
                          <td className="px-4 py-3 font-semibold text-amber-700">
                            <span className="inline-flex items-center gap-1.5">
                              <span>{meal.forecastHeadcount}</span>
                              <span
                                title={rowFormulaTooltip}
                                className="inline-flex h-4 w-4 cursor-help items-center justify-center rounded-full border border-slate-300 text-[10px] font-semibold text-slate-600"
                              >
                                ?
                              </span>
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-800">
                            <span className="inline-flex items-center gap-2">
                              <span>{meal.plannedPortions}</span>
                              {isSurplusRisk && (
                                <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                  surplus risk
                                </span>
                              )}
                            </span>
                          </td>
                        </tr>
                      );
                    }),
                  ])}
                </tbody>
              </table>
            </div>
          );
        })()}
      </section>

      {/* Create / Edit Meals */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">
          Create / Edit Meals (IST)
        </h2>

        <form
          onSubmit={handleCreateMeal}
          className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-3"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Date
            </label>
            <input
              type="date"
              required
              value={date}
              placeholder={data.todayDateIso}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Type
            </label>
            <select
              value={type}
              onChange={(e) =>
                setType(e.target.value as "BREAKFAST" | "LUNCH" | "DINNER")
              }
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900"
            >
              <option value="BREAKFAST">BREAKFAST</option>
              <option value="LUNCH">LUNCH</option>
              <option value="DINNER">DINNER</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Price (₹)
            </label>
            <input
              type="number"
              required
              min="1"
              step="1"
              value={priceRupees}
              placeholder="70"
              onChange={(e) => setPriceRupees(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Cutoff (IST)
            </label>
            <input
              type="datetime-local"
              required
              value={cutoffIst}
              placeholder={`${data.todayDateIso}T09:00`}
              onChange={(e) => setCutoffIst(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Serve Start (IST)
            </label>
            <input
              type="datetime-local"
              required
              value={serveStartIst}
              placeholder={`${data.todayDateIso}T12:30`}
              onChange={(e) => setServeStartIst(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Serve End (IST)
            </label>
            <input
              type="datetime-local"
              required
              value={serveEndIst}
              placeholder={`${data.todayDateIso}T14:30`}
              onChange={(e) => setServeEndIst(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Planned Portions
            </label>
            <input
              type="number"
              min="0"
              step="1"
              value={plannedPortions}
              placeholder="0"
              onChange={(e) => setPlannedPortions(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400"
            />
          </div>

          <div className="space-y-3 md:col-span-3">
            <button
              type="submit"
              disabled={creatingMeal}
              className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {creatingMeal ? "Creating…" : "Create Meal"}
            </button>

            {createFeedback && (
              <div
                className={`rounded-lg border px-4 py-2.5 text-sm ${
                  createFeedback.kind === "error"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800"
                }`}
              >
                {createFeedback.text}
              </div>
            )}
          </div>
        </form>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-800">
              {showPastMeals
                ? "All Meals (Past & Upcoming)"
                : "Upcoming Meals (Today Onwards)"}
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowPastMeals((prev) => !prev);
                setMealsPage(1);
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {showPastMeals ? "Hide past meals" : "Show past meals"}
            </button>
          </div>

          {(() => {
            const filteredMeals = showPastMeals
              ? data.allMeals
              : data.upcomingMeals;
            const totalPages = Math.max(
              1,
              Math.ceil(filteredMeals.length / MEALS_PER_PAGE)
            );
            const currentPage = Math.min(mealsPage, totalPages);
            const startIndex = (currentPage - 1) * MEALS_PER_PAGE;
            const pagedMeals = filteredMeals.slice(
              startIndex,
              startIndex + MEALS_PER_PAGE
            );

            return (
              <>
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                        <th className="px-4 py-3 font-semibold">Date</th>
                        <th className="px-4 py-3 font-semibold">Type</th>
                        <th className="px-4 py-3 font-semibold">Cutoff (IST)</th>
                        <th className="px-4 py-3 font-semibold">
                          Serve Window (IST)
                        </th>
                        <th className="px-4 py-3 font-semibold">Price</th>
                        <th className="px-4 py-3 font-semibold">Planned</th>
                        <th className="px-4 py-3 font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {pagedMeals.map((meal) => {
                        const isEditing = editingRowId === meal.id;
                        const isHighlighted = highlightedMealId === meal.id;

                        if (isEditing) {
                          return (
                            <tr
                              key={meal.id}
                              className="bg-amber-50/40 align-top"
                            >
                              <td className="px-3 py-3">
                                <input
                                  type="date"
                                  value={editDate}
                                  onChange={(e) => setEditDate(e.target.value)}
                                  className="w-36 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                                />
                              </td>
                              <td className="px-3 py-3">
                                <select
                                  value={editType}
                                  onChange={(e) =>
                                    setEditType(
                                      e.target.value as
                                        | "BREAKFAST"
                                        | "LUNCH"
                                        | "DINNER"
                                    )
                                  }
                                  className="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                                >
                                  <option value="BREAKFAST">BREAKFAST</option>
                                  <option value="LUNCH">LUNCH</option>
                                  <option value="DINNER">DINNER</option>
                                </select>
                              </td>
                              <td className="px-3 py-3">
                                <input
                                  type="datetime-local"
                                  value={editCutoffIst}
                                  onChange={(e) =>
                                    setEditCutoffIst(e.target.value)
                                  }
                                  className="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                                />
                              </td>
                              <td className="space-y-1 px-3 py-3">
                                <input
                                  type="datetime-local"
                                  value={editServeStartIst}
                                  onChange={(e) =>
                                    setEditServeStartIst(e.target.value)
                                  }
                                  className="block rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                                />
                                <input
                                  type="datetime-local"
                                  value={editServeEndIst}
                                  onChange={(e) =>
                                    setEditServeEndIst(e.target.value)
                                  }
                                  className="block rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                                />
                              </td>
                              <td className="px-3 py-3">
                                <input
                                  type="number"
                                  min="1"
                                  step="1"
                                  value={editPriceRupees}
                                  onChange={(e) =>
                                    setEditPriceRupees(e.target.value)
                                  }
                                  className="w-20 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                                />
                              </td>
                              <td className="px-3 py-3">
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={editPlannedPortions}
                                  onChange={(e) =>
                                    setEditPlannedPortions(e.target.value)
                                  }
                                  className="w-20 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                                />
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={savingRow}
                                    onClick={() => void handleSaveRow(meal.id)}
                                    className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                                  >
                                    {savingRow ? "Saving…" : "Save"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingRow}
                                    onClick={cancelEditingRow}
                                    className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                  >
                                    Cancel
                                  </button>
                                  {rowEditError && (
                                    <span className="text-xs font-medium text-red-600">
                                      {rowEditError}
                                    </span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr
                            key={meal.id}
                            className={`transition-colors duration-500 ${
                              isHighlighted ? "bg-emerald-50" : ""
                            }`}
                          >
                            <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-900">
                              {formatDayHeader(meal.dateIso)}
                            </td>
                            <td className="px-4 py-3 text-slate-700">
                              {meal.type}
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {formatIstDateTime(meal.cutoffAtIso)}
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {formatIstDateTime(meal.serveStartAtIso)} –{" "}
                              {formatIstDateTime(meal.serveEndAtIso)}
                            </td>
                            <td className="px-4 py-3 text-slate-900">
                              ₹{(meal.pricePaise / 100).toFixed(0)}
                            </td>
                            <td className="px-4 py-3 text-slate-700">
                              {meal.plannedPortions}
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => startEditingRow(meal)}
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Edit
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>
                      Page {currentPage} of {totalPages} ({filteredMeals.length}{" "}
                      meals)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={currentPage <= 1}
                        onClick={() => setMealsPage((p) => Math.max(1, p - 1))}
                        className="rounded border border-slate-300 bg-white px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={currentPage >= totalPages}
                        onClick={() =>
                          setMealsPage((p) => Math.min(totalPages, p + 1))
                        }
                        className="rounded border border-slate-300 bg-white px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </section>

      {liveToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 rounded-lg border border-emerald-200 bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg"
        >
          {liveToast}
        </div>
      )}
    </div>
  );
}
