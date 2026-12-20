import { Role } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { subscribeAdminLiveEvents } from "@/lib/liveEvents";

export const dynamic = "force-dynamic";

const HEARTBEAT_INTERVAL_MS = 25000;

// Streams live scan and meal-state events to authenticated admins via Server-Sent Events.
export async function GET(request: Request): Promise<Response> {
  const { errorResponse } = await requireRole(Role.ADMIN);
  if (errorResponse) {
    return errorResponse;
  }

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      // Safely writes an SSE frame while ignoring writes after the stream closes.
      function sendChunk(text: string): void {
        if (closed) {
          return;
        }
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          handleClose();
        }
      }

      // Unsubscribes from the emitter and stops the heartbeat timer on disconnect.
      function handleClose(): void {
        if (closed) {
          return;
        }
        closed = true;
        clearInterval(heartbeatTimer);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Ignore if already closed.
        }
      }

      // Initial comment so the browser EventSource opens immediately.
      sendChunk(": connected\n\n");

      const unsubscribe = subscribeAdminLiveEvents((event) => {
        sendChunk(`data: ${JSON.stringify(event)}\n\n`);
      });

      const heartbeatTimer = setInterval(() => {
        sendChunk(": heartbeat\n\n");
      }, HEARTBEAT_INTERVAL_MS);

      cleanup = handleClose;
      request.signal.addEventListener("abort", handleClose);
    },
    cancel() {
      if (cleanup) {
        cleanup();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
