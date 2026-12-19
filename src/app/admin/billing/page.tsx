import Link from "next/link";
import { redirect } from "next/navigation";
import { LogoutButton } from "@/components/LogoutButton";
import { getCurrentUser } from "@/lib/auth";
import {
  getAdminMonthlyBilling,
  getCurrentIstMonthKey,
} from "@/lib/billing";

// Formats integer paise into a rupee display string like "₹4,500.00".
function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// Renders the admin monthly billing summary table per student with CSV export.
export default async function AdminBillingPage(props: {
  searchParams: Promise<{ month?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    redirect("/login");
  }

  const params = await props.searchParams;
  const requestedMonth = params.month ?? getCurrentIstMonthKey();
  const billing = await getAdminMonthlyBilling(requestedMonth);

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Admin Monthly Billing
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Totals per student for {billing.monthKey}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/admin"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Dashboard
            </Link>
            <LogoutButton />
          </div>
        </header>

        <div className="flex flex-wrap items-end justify-between gap-4">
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
                defaultValue={billing.monthKey}
                className="mt-1 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900"
              />
            </div>
            <button
              type="submit"
              className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Load Month
            </button>
          </form>

          <a
            href={`/api/admin/billing/csv?month=${encodeURIComponent(billing.monthKey)}`}
            className="rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700"
          >
            Export CSV
          </a>
        </div>

        <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <th className="px-4 py-3 font-semibold">Student</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold">Fixed Fee</th>
                <th className="px-4 py-3 font-semibold">Rebates</th>
                <th className="px-4 py-3 font-semibold">Final Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {billing.rows.map((row) => (
                <tr key={row.userId}>
                  <td className="px-4 py-3 font-medium text-slate-900">
                    {row.name}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{row.email}</td>
                  <td className="px-4 py-3 text-slate-700">
                    {formatRupees(row.monthlyFeePaise)}
                  </td>
                  <td className="px-4 py-3 text-emerald-700">
                    {formatRupees(row.totalRebatesPaise)} ({row.rebateCount})
                  </td>
                  <td className="px-4 py-3 font-semibold text-amber-700">
                    {formatRupees(row.finalAmountDuePaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  );
}
