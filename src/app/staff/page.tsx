import Link from "next/link";
import { redirect } from "next/navigation";
import { LogoutButton } from "@/components/LogoutButton";
import { getCurrentUser } from "@/lib/auth";

// Renders the placeholder staff dashboard page after verifying the signed-in user.
export default async function StaffDashboardPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "STAFF") {
    redirect("/login");
  }

  return (
    <main className="min-h-screen bg-slate-50 p-8">
      <div className="mx-auto flex max-w-4xl items-center justify-between rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            Staff Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Signed in as {user.name} ({user.email})
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/staff/scan"
            className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-700"
          >
            Open QR Scanner
          </Link>
          <LogoutButton />
        </div>
      </div>
    </main>
  );
}
