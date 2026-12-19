"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";

interface QrApiResponse {
  token: string;
  mealId: number;
  mealType: string;
  mealDateIso: string;
  serveEndAtIso: string;
  serverNowMs: number;
  expiresAtMs: number;
  windowMs: number;
}

// Formats a UTC ISO timestamp in Asia/Kolkata for display.
function formatIstTime(isoString: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  }).format(new Date(isoString));
}

// Renders the student's live rotating QR code synced to the server's 30-second window.
export default function StudentQrPage() {
  const [qrData, setQrData] = useState<QrApiResponse | null>(null);
  const [qrImageUrl, setQrImageUrl] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [remainingMs, setRemainingMs] = useState<number>(0);

  // Stores (serverNowMs - clientNowMs) so countdowns use server time, not phone time.
  const serverOffsetMsRef = useRef<number>(0);
  const fetchingRef = useRef<boolean>(false);

  // Fetches a fresh QR token from /api/qr/current and renders it as a data URL.
  const fetchCurrentQr = useCallback(async (): Promise<void> => {
    if (fetchingRef.current) {
      return;
    }
    fetchingRef.current = true;

    try {
      const response = await fetch("/api/qr/current", { cache: "no-store" });
      const data = (await response.json()) as QrApiResponse & { error?: string };

      if (!response.ok) {
        setQrData(null);
        setQrImageUrl(null);
        setErrorMessage(data.error ?? "No active meal QR available.");
        return;
      }

      serverOffsetMsRef.current = data.serverNowMs - Date.now();
      const dataUrl = await QRCode.toDataURL(data.token, {
        width: 320,
        margin: 2,
      });

      setErrorMessage(null);
      setQrData(data);
      setQrImageUrl(dataUrl);
      setRemainingMs(Math.max(0, data.expiresAtMs - data.serverNowMs));
    } catch {
      setErrorMessage("Network error while loading QR code.");
    } finally {
      setLoading(false);
      fetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchCurrentQr();
  }, [fetchCurrentQr]);

  useEffect(() => {
    if (!qrData) {
      return;
    }

    const timer = setInterval(() => {
      const estimatedServerNowMs = Date.now() + serverOffsetMsRef.current;
      const msLeft = qrData.expiresAtMs - estimatedServerNowMs;

      if (msLeft <= 0) {
        setRemainingMs(0);
        fetchCurrentQr();
      } else {
        setRemainingMs(msLeft);
      }
    }, 200);

    return () => clearInterval(timer);
  }, [qrData, fetchCurrentQr]);

  const windowMs = qrData?.windowMs ?? 30000;
  const progressPercent = Math.min(
    100,
    Math.max(0, (remainingMs / windowMs) * 100)
  );
  const secondsLeft = Math.ceil(remainingMs / 1000);

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/student"
            className="text-sm font-medium text-amber-700 hover:underline"
          >
            ← Back to Bookings
          </Link>
          <span className="text-xs text-slate-500">Server-synced 30s QR</span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-xl font-semibold text-slate-900">
            Dining Hall QR Pass
          </h1>

          {loading ? (
            <p className="mt-8 text-sm text-slate-500">Loading your QR pass...</p>
          ) : errorMessage ? (
            <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              {errorMessage}
            </div>
          ) : qrData && qrImageUrl ? (
            <div className="mt-5 space-y-4">
              <p className="text-sm text-slate-600">
                <span className="font-semibold text-slate-900">
                  {qrData.mealType}
                </span>{" "}
                ({qrData.mealDateIso}) • Serving until{" "}
                {formatIstTime(qrData.serveEndAtIso)} IST
              </p>

              <div className="flex justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrImageUrl}
                  alt="Rotating meal QR code"
                  className="h-72 w-72 rounded-lg border border-slate-200 bg-white p-2"
                />
              </div>

              <div className="space-y-1.5 text-left">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>Refreshing automatically</span>
                  <span className="font-medium tabular-nums">
                    {secondsLeft}s left
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-amber-600 transition-all duration-200"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
