"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  enqueueOfflineScan,
  getQueuedScanCount,
  getQueuedScans,
  removeQueuedScans,
} from "@/lib/offlineScanQueue";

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
      kind: "QUEUED";
      message: string;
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

// Formats a sync summary string like "Synced 3: 2 OK, 1 already used".
function formatSyncSummary(summary: {
  total: number;
  ok: number;
  alreadyUsed: number;
  rejected: number;
}): string {
  const parts: string[] = [`${summary.ok} OK`];
  if (summary.alreadyUsed > 0) {
    parts.push(`${summary.alreadyUsed} already used`);
  }
  if (summary.rejected > 0) {
    parts.push(`${summary.rejected} rejected`);
  }
  return `Synced ${summary.total}: ${parts.join(", ")}`;
}

// Mobile-first continuous QR scanner for dining-hall staff with offline IndexedDB queueing.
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
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [queuedCount, setQueuedCount] = useState<number>(0);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);

  // Refs are used instead of React state because state updates are asynchronous:
  // two camera frames arriving milliseconds apart would both pass a state-based
  // check before React re-renders, causing duplicate /api/scan requests.
  const isBusyRef = useRef<boolean>(false);
  const syncingRef = useRef<boolean>(false);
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

  // Flushes any offline-queued scans to POST /api/scan/sync when the device is online.
  const syncQueuedScans = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) {
      return;
    }
    syncingRef.current = true;

    try {
      const queued = await getQueuedScans();
      if (queued.length === 0) {
        setQueuedCount(0);
        return;
      }

      const response = await fetch("/api/scan/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: queued.map((item) => ({
            token: item.token,
            scannedAtMs: item.scannedAtMs,
          })),
        }),
      });

      if (!response.ok) {
        return;
      }

      const data = (await response.json()) as {
        summary: {
          total: number;
          ok: number;
          alreadyUsed: number;
          rejected: number;
        };
      };

      const idsToDelete = queued
        .map((item) => item.id)
        .filter((id): id is number => typeof id === "number");
      await removeQueuedScans(idsToDelete);

      const remainingCount = await getQueuedScanCount();
      setQueuedCount(remainingCount);
      if (data.summary.ok > 0) {
        setTodayScanCount((count) => count + data.summary.ok);
      }
      setSyncBanner(formatSyncSummary(data.summary));
    } catch {
      // Keep items in IndexedDB if the network drops again during sync.
    } finally {
      syncingRef.current = false;
    }
  }, []);

  // Queues a scan locally in IndexedDB and displays the amber offline overlay.
  const queueScanOffline = useCallback(
    async (decodedText: string, scannedAtMs: number) => {
      await enqueueOfflineScan(decodedText, scannedAtMs);
      const count = await getQueuedScanCount();
      setQueuedCount(count);
      showOverlayAndResume({
        kind: "QUEUED",
        message: "Queued – will verify when online",
      });
    },
    [showOverlayAndResume]
  );

  // Sends a scanned QR token to POST /api/scan, or queues it in IndexedDB when offline.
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

      if (!navigator.onLine) {
        await queueScanOffline(decodedText, nowMs);
        return;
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
        setIsOnline(false);
        await queueScanOffline(decodedText, nowMs);
      }
    },
    [queueScanOffline, showOverlayAndResume]
  );

  // Registers the service worker, tracks online/offline status, and syncs queued scans.
  useEffect(() => {
    setIsOnline(navigator.onLine);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Ignore service worker registration errors in unsupported contexts.
      });
    }

    void getQueuedScanCount().then((count) => {
      setQueuedCount(count);
      if (count > 0 && navigator.onLine) {
        void syncQueuedScans();
      }
    });

    function handleOnline(): void {
      setIsOnline(true);
      void syncQueuedScans();
    }

    function handleOffline(): void {
      setIsOnline(false);
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [syncQueuedScans]);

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
        <header className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">Dining Hall Scanner</h1>
            <p className="text-xs text-slate-400">
              {isOnline
                ? "Online • Ready to verify"
                : "Offline • Scans will queue locally"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {queuedCount > 0 && (
              <span className="rounded-full bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-300">
                Queued: {queuedCount}
              </span>
            )}
            <Link
              href="/staff"
              className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Dashboard
            </Link>
          </div>
        </header>

        {syncBanner && (
          <div className="rounded-lg border border-emerald-700 bg-emerald-950/70 px-3 py-2 text-xs font-medium text-emerald-200">
            {syncBanner}
          </div>
        )}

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
            overlay.kind === "OK"
              ? "bg-emerald-600"
              : overlay.kind === "QUEUED"
                ? "bg-amber-500"
                : "bg-red-600"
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
          ) : overlay.kind === "QUEUED" ? (
            <>
              <p className="text-4xl font-extrabold tracking-wide">QUEUED</p>
              <p className="mt-4 max-w-sm text-xl font-medium text-amber-50">
                {overlay.message}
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
