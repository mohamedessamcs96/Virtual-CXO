/**
 * SSE stream of board-session events (spec §13.2). Replays stored events, then follows the
 * live session. Sessions run server-side, so a refresh or dropped connection loses nothing.
 */
import type { NextRequest } from "next/server";
import { runSession } from "@/server/board/orchestrator";
import { sessions } from "@/server/store";
import type { SessionEvent } from "@/lib/types";

const TERMINAL = new Set(["package.ready", "session.abstained", "error"]);

export async function GET(req: NextRequest, ctx: RouteContext<"/api/v1/board-sessions/[id]/stream">) {
  const { id } = await ctx.params;
  const rec = await sessions.get(id);
  if (!rec) return Response.json({ error: "session_not_found" }, { status: 404 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const send = (e: SessionEvent) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
        if (TERMINAL.has(e.type)) finish();
      };
      const heartbeat = setInterval(() => !closed && controller.enqueue(encoder.encode(`: keep-alive\n\n`)), 15_000);
      let unsubscribe = () => {};
      const finish = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        controller.enqueue(encoder.encode(`event: end\ndata: {}\n\n`));
        controller.close();
      };
      req.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
      });

      // Subscribe first so nothing emitted during replay is missed, then de-duplicate by seq.
      let lastSeq = 0;
      unsubscribe = sessions.subscribe(id, (e) => {
        if (e.seq > lastSeq) {
          lastSeq = e.seq;
          send(e);
        }
      });
      for (const e of [...rec.events]) {
        lastSeq = Math.max(lastSeq, e.seq);
        send(e);
      }
      const status = rec.session.status;
      if (status === "queued" && !sessions.isRunning(id)) void runSession(id);
      else if (!sessions.isRunning(id) && status !== "queued" && !closed) {
        if (status === "error" && !rec.events.some((e) => e.type === "error"))
          send({ type: "error", session_id: id, phase: "package", seq: lastSeq + 1, payload: { message: "This session was interrupted by a server restart. Start it again from the Decision Room." } });
        finish();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
