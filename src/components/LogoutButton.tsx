"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// Renders a button that calls /api/auth/logout and sends the user back to /login.
export function LogoutButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  // Clears the session cookie on the server and navigates to the login page.
  async function handleLogout(): Promise<void> {
    setLoading(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={loading}
      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
    >
      {loading ? "Signing out..." : "Log out"}
    </button>
  );
}
