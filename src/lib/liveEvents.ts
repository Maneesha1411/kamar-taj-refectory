import { EventEmitter } from "events";
import type { MealType } from "@/generated/prisma/client";

export type AdminLiveEvent =
  | {
      type: "scan";
      mealId: number;
      mealType: MealType;
      studentName: string;
    }
  | {
      type: "mealState";
      lockedCount: number;
      servingCount: number;
      closedCount: number;
    };

const ADMIN_LIVE_CHANNEL = "admin-live-event";

const globalForLiveEvents = globalThis as unknown as {
  adminLiveEmitter: EventEmitter | undefined;
};

// Returns a process-wide EventEmitter singleton so API routes and SSE streams share events.
function getEmitter(): EventEmitter {
  if (!globalForLiveEvents.adminLiveEmitter) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(100);
    globalForLiveEvents.adminLiveEmitter = emitter;
  }
  return globalForLiveEvents.adminLiveEmitter;
}

// Publishes a live update to all connected /api/admin/live SSE clients.
export function publishAdminLiveEvent(event: AdminLiveEvent): void {
  getEmitter().emit(ADMIN_LIVE_CHANNEL, event);
}

// Subscribes to live admin events and returns an unsubscribe cleanup function.
export function subscribeAdminLiveEvents(
  listener: (event: AdminLiveEvent) => void
): () => void {
  const emitter = getEmitter();
  emitter.on(ADMIN_LIVE_CHANNEL, listener);
  return () => {
    emitter.off(ADMIN_LIVE_CHANNEL, listener);
  };
}
