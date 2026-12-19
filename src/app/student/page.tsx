import Link from "next/link";
import { redirect } from "next/navigation";
import { LogoutButton } from "@/components/LogoutButton";
import { StudentMealGrid } from "@/components/StudentMealGrid";
import { getCurrentUser } from "@/lib/auth";
import { getStudentMealsForNext7Days } from "@/lib/bookings";

// Renders the student meal-booking dashboard for the next 7 IST days.
export default async function StudentDashboardPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "STUDENT") {
    redirect("/login");
  }

  const meals = await getStudentMealsForNext7Days(user.id);
  const initialNowMs = Date.now();

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Meal Bookings — Next 7 Days
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Signed in as {user.name} ({user.email})
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/student/billing"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Billing
            </Link>
            <Link
              href="/student/qr"
              className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-700"
            >
              My Meal QR
            </Link>
            <LogoutButton />
          </div>
        </header>

        <StudentMealGrid initialMeals={meals} initialNowMs={initialNowMs} />
      </div>
    </main>
  );
}
