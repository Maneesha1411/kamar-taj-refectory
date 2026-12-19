"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

interface StaffScannerClientProps {
  initialTodayScanCount: number;
}

type OverlayState =
  | {
      kind: "OK";
      studentName: string;
      dietaryPreference: string;
      roundTripMs: number;
    }
  | {
      kind: "ERROR";
      headline: string;
      reason: string;
      roundTripMs: number;
    }
  | null;

const OVERLAY_DURATION_MS = 2500;
const SAME_QR_COOLDOWN_MS = 10000;

// Maps the server's scan error response to a short, high-contrast headline for staff.
function formatErrorHeadline(status?: string, reason?: string): string {
  if (status === "ALREADY USED") {
    return "ALREADY USED";
  }
  const lowerReason = (reason ?? "").toLowerCase();
  if (lowerReason.includes("expired")) {
    return "EXPIRED";
  }
  if (lowerReason.includes("opted in") || status === "NOT_ELIGIBLE") {
    return "NOT BOOKED";
  }
  return "INVALID";
}

// Mobile-first continuous QR scanner for dining-hall staff using the rear camera.
export function StaffScannerClient({
  initialTodayScanCount,
}: StaffScannerClientProps) {
  const [overlay, setOverlay] = useState<OverlayState>(null);
  const [todayScanCount, setTodayScanCount] = useState<number>(
    initialTodayScanCount
  );
  const [lastRoundTripMs, setLastRoundTripMs] = useState<number | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState<boolean>(false);

  // Refs are used instead of React state because state updates are asynchronous:
  // two camera frames arriving milliseconds apart would both pass a state-based
  // check before React re-renders, causing duplicate /api/scan requests.
  const isBusyRef = useRef<boolean>(false);
  const lastScannedRef = useRef<{ text: string; atMs: number } | null>(null);
  const scannerRef = useRef<import("html5-qrcode").Html5Qrcode | null>(null);
  const overlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Displays the full-screen result overlay for 2.5 seconds, then unlocks and resumes scanning.
  const showOverlayAndResume = useCallback((nextOverlay: OverlayState) => {
    if (overlayTimerRef.current) {
      clearTimeout(overlayTimerRef.current);
    }

    setOverlay(nextOverlay);

    overlayTimerRef.current = setTimeout(() => {
      setOverlay(null);
      isBusyRef.current = false;

      if (scannerRef.current) {
        try {
          scannerRef.current.resume();
        } catch {
          // Ignore if the scanner is already running or unmounted.
        }
      }
    }, OVERLAY_DURATION_MS);
  }, []);

  // Sends a scanned QR token to POST /api/scan while holding the busy ref lock.
  const handleQrToken = useCallback(
    async (decodedText: string) => {
      // Ignore all frames while a request is in flight or the result overlay is visible.
      if (isBusyRef.current) {
        return;
      }

      const nowMs = Date.now();
      const previous = lastScannedRef.current;

      // Ignore the exact same QR text for 10 seconds to prevent repeated camera frames
      // from re-submitting a token that was just scanned on this device.
      if (
        previous &&
        previous.text === decodedText &&
        nowMs - previous.atMs < SAME_QR_COOLDOWN_MS
      ) {
        return;
      }

      isBusyRef.current = true;
      lastScannedRef.current = { text: decodedText, atMs: nowMs };

      if (scannerRef.current) {
        try {
          scannerRef.current.pause(true);
        } catch {
          // Ignore if pause is not supported in the current scanner state.
        }
      }

      const startedAtMs = performance.now();

      try {
        const response = await fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: decodedText }),
        });

        const roundTripMs = Math.round(performance.now() - startedAtMs);
        setLastRoundTripMs(roundTripMs);

        const data = (await response.json()) as {
          status?: string;
          studentName?: string;
          dietaryPreference?: string;
          error?: string;
        };

        if (response.ok && data.status === "OK") {
          setTodayScanCount((count) => count + 1);
          showOverlayAndResume({
            kind: "OK",
            studentName: data.studentName ?? "Student",
            dietaryPreference: data.dietaryPreference ?? "",
            roundTripMs,
          });
          return;
        }

        const headline = formatErrorHeadline(data.status, data.error);
        showOverlayAndResume({
          kind: "ERROR",
          headline,
          reason: data.error ?? headline,
          roundTripMs,
        });
      } catch {
        const roundTripMs = Math.round(performance.now() - startedAtMs);
        setLastRoundTripMs(roundTripMs);
        showOverlayAndResume({
          kind: "ERROR",
          headline: "INVALID",
          reason: "Network error while verifying QR code",
          roundTripMs,
        });
      }
    },
    [showOverlayAndResume]
  );

  useEffect(() => {
    let isMounted = true;
    let scannerInstance: import("html5-qrcode").Html5Qrcode | null = null;

    // Initializes html5-qrcode on the rear camera for continuous scanning.
    async function startScanner(): Promise<void> {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (!isMounted) {
          return;
        }

        const scanner = new Html5Qrcode("staff-qr-reader");
        scannerInstance = scanner;
        scannerRef.current = scanner;

        await scanner.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 250, height: 250 } },
          (decodedText) => {
            void handleQrToken(decodedText);
          },
          () => {
            // Ignore per-frame decode misses when no QR is in view.
          }
        );

        if (isMounted) {
          setCameraReady(true);
        }
      } catch (error) {
        if (isMounted) {
          const message =
            error instanceof Error
              ? error.message
              : "Could not access rear camera. Ensure HTTPS or localhost.";
          setCameraError(message);
        }
      }
    }

    void startScanner();

    return () => {
      isMounted = false;
      scannerRef.current = null;
      if (overlayTimerRef.current) {
        clearTimeout(overlayTimerRef.current);
      }
      if (scannerInstance) {
        scannerInstance
          .stop()
          .then(() => scannerInstance?.clear())
          .catch(() => {
            // Ignore cleanup errors if the camera was never started.
          });
      }
    };
  }, [handleQrToken]);

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-6 text-white">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold">Dining Hall Scanner</h1>
            <p className="text-xs text-slate-400">
              Point rear camera at student&apos;s QR pass
            </p>
          </div>
          <Link
            href="/staff"
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            Dashboard
          </Link>
        </header>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
            <p className="text-xs text-slate-400">Today&apos;s Scans</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">
              {todayScanCount}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
            <p className="text-xs text-slate-400">Round-Trip Time</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">
              {lastRoundTripMs !== null ? `${lastRoundTripMs} ms` : "—"}
            </p>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 p-3">
          <div id="staff-qr-reader" className="w-full" />
          {!cameraReady && !cameraError && (
            <p className="py-8 text-center text-sm text-slate-400">
              Starting rear camera...
            </p>
          )}
          {cameraError && (
            <div className="rounded-lg border border-red-800 bg-red-950/60 p-4 text-sm text-red-200">
              Camera unavailable: {cameraError}
            </div>
          )}
        </div>
      </div>

      {overlay && (
        <div
          role="status"
          aria-live="assertive"
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center px-6 text-center ${
            overlay.kind === "OK" ? "bg-emerald-600" : "bg-red-600"
          } text-white`}
        >
          {overlay.kind === "OK" ? (
            <>
              <p className="text-5xl font-extrabold tracking-wide">OK</p>
              <p className="mt-4 text-3xl font-bold">{overlay.studentName}</p>
              <span className="mt-3 rounded-full bg-white/20 px-5 py-1.5 text-xl font-semibold tracking-wider">
                {overlay.dietaryPreference}
              </span>
              <p className="mt-6 text-sm text-emerald-100">
                {overlay.roundTripMs} ms
              </p>
            </>
          ) : (
            <>
              <p className="text-4xl font-extrabold tracking-wide">
                {overlay.headline}
              </p>
              <p className="mt-4 max-w-sm text-xl font-medium text-red-100">
                {overlay.reason}
              </p>
              <p className="mt-6 text-sm text-red-100">
                {overlay.roundTripMs} ms
              </p>
            </>
          )}
        </div>
      )}
    </main>
  );
}
