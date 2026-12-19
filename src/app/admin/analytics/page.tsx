import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminAnalyticsCharts } from "@/components/AdminAnalyticsCharts";
import { LogoutButton } from "@/components/LogoutButton";
import { getAdminAnalyticsData } from "@/lib/analytics";
import { getCurrentUser } from "@/lib/auth";

// Renders the admin food-waste and demand analytics page using Recharts.
export default async function AdminAnalyticsPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    redirect("/login");
  }

  const analytics = await getAdminAnalyticsData();

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Admin Analytics &amp; Food Waste
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              14-day consumption trends, waste rates, and surplus alerts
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

        <AdminAnalyticsCharts data={analytics} />
      </div>
    </main>
  );
}
