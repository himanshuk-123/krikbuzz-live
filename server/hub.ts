import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { Match } from "./match.ts";

const MAX_WAITING_BYTES = 4_000_000;
const HEARTBEAT_MS = 30_000;

/** Sends every ball, chat message and update of a match to every connected fan. */
export function attachHub(server: Server, matches: Map<string, Match>) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const alive = new WeakSet<WebSocket>();

  const rooms = new Map([...matches.keys()].map((id) => [id, new Set<WebSocket>()]));

  const send = (socket: WebSocket, json: string) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    // A fan who cannot keep up is dropped. Their app reconnects and replays what it missed.
    if (socket.bufferedAmount > MAX_WAITING_BYTES) socket.terminate();
    else socket.send(json);
  };

  for (const [id, match] of matches) match.listeners.push(({ json }) => rooms.get(id)!.forEach((socket) => send(socket, json)));

  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    const url = URL.parse(request.url ?? "/", "http://localhost"); // null when malformed
    const match = matches.get(url?.searchParams.get("matchId") ?? "");
    const since = url?.searchParams.get("since") ?? null;
    const badSince = since !== null && !/^\d{1,10}$/.test(since);
    if (url?.pathname !== "/ws" || !match || badSince) {
      socket.end(`HTTP/1.1 ${badSince ? "400 Bad Request" : "404 Not Found"}\r\nConnection: close\r\n\r\n`);
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      // No `await` between the replay and joining the room. Node runs this in one
      // step, so a live ball cannot arrive in the middle and be lost or out of order.
      if (since !== null) for (const { json } of match.since(Number(since))) ws.send(json);
      const room = rooms.get(match.id)!;
      room.add(ws);
      alive.add(ws);
      ws.on("pong", () => alive.add(ws));
      ws.on("close", () => room.delete(ws));
      ws.on("error", () => ws.terminate());
    });
  });

  // Phones often vanish without closing the connection, so check that each one answers.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) ws.terminate();
      alive.delete(ws);
      ws.ping();
    }
  }, HEARTBEAT_MS);

  return {
    fans: (id: string) => rooms.get(id)!.size,
    broadcast(id: string, message: { type: string; [key: string]: unknown }) {
      const json = JSON.stringify(message);
      rooms.get(id)!.forEach((socket) => send(socket, json));
    },
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
    },
  };
}
