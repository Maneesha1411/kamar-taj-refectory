"use client";

import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { AdminAnalyticsData } from "@/lib/analytics";

interface AdminAnalyticsChartsProps {
  data: AdminAnalyticsData;
}

// Formats integer paise into a whole-rupee summary string like "₹6,240".
function formatRupeesRounded(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

// Renders surplus alerts, 4 summary KPI cards, an insight sentence, and Recharts charts.
export function AdminAnalyticsCharts({ data }: AdminAnalyticsChartsProps) {
  const maxWastePercent = Math.max(
    ...data.wasteByType.map((item) => item.wastePercent),
    0
  );

  return (
    <div className="space-y-6">
      {data.surplusAlerts.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950 shadow-sm">
          <h2 className="text-base font-semibold">
            Surplus Redistribution Alert
          </h2>
          <p className="mt-1 text-sm text-amber-900">
            The following upcoming meals have a head-count forecast more than
            15% below planned kitchen portions. Consider reducing prep or
            arranging surplus redistribution:
          </p>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
            {data.surplusAlerts.map((alert) => (
              <li key={alert.mealId}>
                <span className="font-semibold">
                  {alert.dateIso} {alert.type}
                </span>
                : forecast {alert.forecastHeadcount} vs planned{" "}
                {alert.plannedPortions} ({alert.belowPlanPercent}% below plan)
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 4 Summary Cards + Auto-generated Insight */}
      <section className="space-y-3">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium text-slate-500">
              Meals Served (14d)
            </p>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {data.summary.mealsServed}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium text-slate-500">
              Average Waste %
            </p>
            <p className="mt-2 text-2xl font-bold text-amber-700">
              {data.summary.averageWastePercent}%
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Wasted Meals</p>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {data.summary.wastedMeals}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium text-slate-500">
              Est. Cost of Waste
            </p>
            <p className="mt-2 text-2xl font-bold text-red-700">
              {formatRupeesRounded(data.summary.estimatedWasteCostPaise)}
            </p>
          </div>
        </div>

        <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 shadow-sm">
          <span className="font-semibold text-slate-900">Insight:</span>{" "}
          {data.summary.insightSentence}
        </p>
      </section>

      {/* Projected vs Consumed Line Chart with Shaded Waste Gap */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          Projected vs Consumed Meals — Last 14 Closed Days
        </h2>
        {data.dailySeries.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">
            No fully closed days yet. Run{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5">
              npm run seed:history
            </code>{" "}
            in development to populate 14 days of history.
          </p>
        ) : (
          <div className="mt-4 h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.dailySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  dataKey="dateLabel"
                  interval={0}
                  tick={{ fontSize: 11, fill: "#475569" }}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 12, fill: "#475569" }}
                />
                <Tooltip />
                <Legend />
                <Area
                  type="monotone"
                  dataKey="consumed"
                  stackId="wasteGap"
                  stroke="none"
                  fill="transparent"
                  legendType="none"
                  tooltipType="none"
                />
                <Area
                  type="monotone"
                  dataKey="wasted"
                  name="Wasted meals"
                  stackId="wasteGap"
                  stroke="none"
                  fill="#fca5a5"
                  fillOpacity={0.35}
                />
                <Line
                  type="monotone"
                  dataKey="projected"
                  name="Projected (Opted-In)"
                  stroke="#d97706"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                />
                <Line
                  type="monotone"
                  dataKey="consumed"
                  name="Consumed (Redeemed)"
                  stroke="#059669"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Waste % by Meal Type Bar Chart */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          Food Waste % by Meal Type (Last 14 Closed Days)
        </h2>
        <div className="mt-4 h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.wasteByType}
              margin={{ top: 24, right: 16, left: 0, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#475569" }} />
              <YAxis
                unit="%"
                domain={[0, "dataMax + 5"]}
                tick={{ fontSize: 12, fill: "#475569" }}
              />
              <Tooltip formatter={(value) => [`${value}%`, "Waste"]} />
              <Bar
                dataKey="wastePercent"
                name="Waste %"
                barSize={44}
                radius={[4, 4, 0, 0]}
              >
                {data.wasteByType.map((entry) => (
                  <Cell
                    key={entry.mealType}
                    fill={
                      maxWastePercent > 0 &&
                      entry.wastePercent === maxWastePercent
                        ? "#d97706"
                        : "#64748b"
                    }
                  />
                ))}
                <LabelList
                  dataKey="wastePercent"
                  position="top"
                  formatter={(value) => `${value}%`}
                  style={{ fontSize: 12, fontWeight: 600, fill: "#1e293b" }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
