import Link from "next/link";
import { redirect } from "next/navigation";
import { LogoutButton } from "@/components/LogoutButton";
import { getCurrentUser } from "@/lib/auth";
import {
  getCurrentIstMonthKey,
  getStudentMonthlyStatement,
} from "@/lib/billing";

// Formats integer paise into a rupee display string like "₹4,500.00".
function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// Renders the student's monthly billing statement (fixed fee, rebates list, final amount due).
export default async function StudentBillingPage(props: {
  searchParams: Promise<{ month?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user || user.role !== "STUDENT") {
    redirect("/login");
  }

  const params = await props.searchParams;
  const requestedMonth = params.month ?? getCurrentIstMonthKey();
  const statement = await getStudentMonthlyStatement(user.id, requestedMonth);

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Monthly Billing Statement
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {user.name} ({user.email})
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/student"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Bookings
            </Link>
            <LogoutButton />
          </div>
        </header>

        <form method="GET" className="flex items-end gap-3">
          <div>
            <label
              htmlFor="month"
              className="block text-xs font-medium text-slate-700"
            >
              Billing Month
            </label>
            <input
              id="month"
              name="month"
              type="month"
              defaultValue={statement.monthKey}
              className="mt-1 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900"
            />
          </div>
          <button
            type="submit"
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            View
          </button>
        </form>

        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Fixed Monthly Fee</p>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {formatRupees(statement.monthlyFeePaise)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium text-slate-500">
              Opt-Out Rebates ({statement.rebates.length})
            </p>
            <p className="mt-2 text-2xl font-bold text-emerald-700">
              − {formatRupees(statement.totalRebatesPaise)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Final Amount Due</p>
            <p className="mt-2 text-2xl font-bold text-amber-700">
              {formatRupees(statement.finalAmountDuePaise)}
            </p>
          </div>
        </section>

        <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Rebates for {statement.monthKey}
            </h2>
          </div>

          {statement.rebates.length === 0 ? (
            <p className="px-4 py-6 text-sm text-slate-600">
              No opt-out rebates recorded for {statement.monthKey}.
            </p>
          ) : (
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Meal</th>
                  <th className="px-4 py-3 font-semibold">Rebate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {statement.rebates.map((rebate) => (
                  <tr key={rebate.id}>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {rebate.mealDateIso}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {rebate.mealType}
                    </td>
                    <td className="px-4 py-3 font-medium text-emerald-700">
                      {formatRupees(rebate.amountPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </main>
  );
}
