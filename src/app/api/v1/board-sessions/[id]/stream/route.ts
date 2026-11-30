/**
 * SSE stream of board-session events (spec §13.2). Replays stored events, then follows the
 * session: live from memory when it runs in this instance, otherwise by polling storage
 * (serverless hosts route requests to different instances).
 */
import type { NextRequest } from "next/server";
import { runSession } from "@/server/board/orchestrator";
import { sessions } from "@/server/store";
import { readSession, SESSION_COOKIE } from "@/server/auth";
import type { SessionEvent } from "@/lib/types";
import { sleep } from "@/lib/utils";

export const maxDuration = 300;

const TERMINAL = new Set(["package.ready", "session.abstained", "error"]);

export async function GET(req: NextRequest, ctx: RouteContext<"/api/v1/board-sessions/[id]/stream">) {
  const { id } = await ctx.params;
  const auth = await readSession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!auth) return Response.json({ error: "unauthorized" }, { status: 401 });
  const rec = await sessions.get(id, auth.email).catch(() => null);
  if (!rec) return Response.json({ error: "session_not_found" }, { status: 404 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      let lastSeq = 0;
      let unsubscribe = () => {};
      const finish = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.enqueue(encoder.encode(`event: end\ndata: {}\n\n`));
          controller.close();
        } catch {}
      };
      const send = (e: SessionEvent) => {
        if (closed || e.seq <= lastSeq) return;
        lastSeq = e.seq;
        controller.enqueue(encoder.encode(`id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
        if (TERMINAL.has(e.type)) finish();
      };
      const heartbeat = setInterval(() => {
        if (!closed) controller.enqueue(encoder.encode(`: keep-alive\n\n`));
      }, 15_000);
      req.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
      });

      unsubscribe = sessions.subscribe(id, send);
      rec.events.forEach(send);
      if (closed) return;

      // Start the run here if nobody has (claim inside runSession prevents double runs).
      if (rec.session.status === "queued") void runSession(id);
      if (rec.session.status === "error" && !rec.events.some((e) => e.type === "error")) {
        send({ type: "error", session_id: id, phase: "package", seq: lastSeq + 1, payload: { message: "This session was interrupted. Start it again from the Decision Room." } });
        return;
      }

      // Poll storage for events produced by another instance.
      const deadline = Date.now() + 290_000;
      while (!closed && Date.now() < deadline) {
        await sleep(sessions.isRunning(id) ? 1500 : 900);
        if (closed) break;
        const fresh = await sessions.get(id).catch(() => null);
        if (!fresh) break;
        fresh.events.forEach(send);
        if (!closed && ["complete", "abstained", "error"].includes(fresh.session.status) && !sessions.isRunning(id)) {
          if (!fresh.events.some((e) => TERMINAL.has(e.type))) finish();
        }
      }
      finish();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
