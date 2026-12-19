import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminDashboardClient } from "@/components/AdminDashboardClient";
import { LogoutButton } from "@/components/LogoutButton";
import { getCurrentUser } from "@/lib/auth";
import { getAdminDashboardData } from "@/lib/adminDashboard";

// Renders the admin dashboard with today's meals, head-count forecasts, and meal management.
export default async function AdminDashboardPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    redirect("/login");
  }

  const data = await getAdminDashboardData();
  const initialNowMs = Date.now();

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Admin Dashboard
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Signed in as {user.name} ({user.email})
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/admin/analytics"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Analytics
            </Link>
            <Link
              href="/admin/billing"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Monthly Billing
            </Link>
            <LogoutButton />
          </div>
        </header>

        <AdminDashboardClient data={data} initialNowMs={initialNowMs} />
      </div>
    </main>
  );
}
