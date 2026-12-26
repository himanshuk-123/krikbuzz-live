import { useEffect, useState } from "react";
import { applyDelivery, type Ball, type ChatMessage, type Commentary, type GameState } from "../../shared/cricket.ts";
import type { LeaderboardRow } from "../../shared/predictions.ts";
import { api, ApiError } from "./api.ts";

const FEED_LENGTH = 60;

type Message = Ball | ChatMessage | { type: "commentary"; lines: Commentary[] } | { type: "leaderboard"; leaderboard: LeaderboardRow[] };
type Snapshot = { match: { id: string; title: string }; state: GameState; recent: Ball[] };
export type Connection = "connecting" | "live" | "reconnecting" | "offline";

const savedKey = (id: string) => `krikbuzz-match-${id}`;
/** The last scorecard this phone saw, for opening the app without a network. */
function readSaved(id: string): Snapshot | null {
  try {
    return JSON.parse(localStorage.getItem(savedKey(id)) ?? "null");
  } catch {
    return null;
  }
}

/**
 * Loads the match once, then keeps it up to date over a WebSocket.
 * After a lost connection it asks for every ball after the last one it has.
 */
export function useLiveMatch(id: string) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connection, setConnection] = useState<Connection>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [chat, setChat] = useState<ChatMessage[] | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[] | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current: Snapshot | null = null; // always the newest, even before React has rendered it
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let stopped = false;

    const show = (next: Snapshot) => {
      setSnapshot((current = next));
      try {
        localStorage.setItem(savedKey(id), JSON.stringify(next));
      } catch {
        /* storage is full or blocked: only the offline copy is lost */
      }
    };

    // Chat and leaderboard are fetched on every connect, to fill in what was missed.
    const refresh = () => {
      api<{ messages: ChatMessage[] }>(`/matches/${id}/chat`).then((data) => !stopped && setChat(data.messages)).catch(() => {});
      api<{ leaderboard: LeaderboardRow[] }>(`/matches/${id}/leaderboard`).then((data) => !stopped && setLeaderboard(data.leaderboard)).catch(() => {});
    };

    const later = (next: () => void) => {
      clearTimeout(timer);
      // Wait longer each time. The random part stops all fans returning in the same instant.
      timer = setTimeout(next, Math.min(10_000, 500 * 2 ** failures++) * (0.5 + Math.random() / 2));
    };

    async function load() {
      try {
        const loaded = await api<Snapshot>(`/matches/${id}`);
        if (stopped) return;
        show(loaded);
        setError(null);
        connect();
      } catch (cause) {
        if (stopped) return;
        const gone = cause instanceof ApiError && cause.status === 404;
        const saved = gone ? null : readSaved(id);
        if (!current && saved) {
          setSnapshot(saved); // shown, but not used as `current`: the real one is loaded when the network is back
          setConnection("offline");
        } else if (!current) setError((cause as Error).message);
        if (!gone) later(load);
      }
    }

    function connect() {
      const old = socket;
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${scheme}://${location.host}/ws?matchId=${id}&since=${current!.state.seq}`);
      socket = ws;
      old?.close(); // never keep two connections open
      ws.onopen = () => {
        failures = 0;
        setConnection("live");
        refresh();
      };
      ws.onmessage = (event) => {
        const message = JSON.parse(event.data) as Message;
        if (ws !== socket) return;
        if (message.type === "chat") return setChat((list) => [...(list ?? []).filter((m) => m.id !== message.id), message].slice(-100));
        if (message.type === "leaderboard") return setLeaderboard(message.leaderboard);
        if (message.type === "commentary") {
          const lines = new Map(message.lines.map((line) => [line.seq, line]));
          return show({ ...current!, recent: current!.recent.map((b) => (lines.has(b.seq) ? { ...b, commentary: lines.get(b.seq)! } : b)) });
        }
        const ball = message;
        if (ball.type !== "ball" || ball.seq <= current!.state.seq) return;
        if (ball.seq !== current!.state.seq + 1) return resync(); // away longer than the server keeps balls
        show({
          ...current!,
          state: applyDelivery(current!.state, ball, ball.seq),
          recent: [...current!.recent, ball].slice(-FEED_LENGTH),
        });
      };
      ws.onclose = () => {
        if (stopped || ws !== socket) return;
        setConnection("reconnecting");
        later(connect);
      };
    }

    function resync() {
      const old = socket;
      socket = undefined;
      old?.close();
      void load();
    }

    // Do not wait for a timeout when the phone already knows about the network.
    const offline = () => socket?.close();
    const online = () => {
      if (socket?.readyState === WebSocket.OPEN) return;
      clearTimeout(timer);
      failures = 0;
      if (current) connect();
      else void load();
    };
    addEventListener("offline", offline);
    addEventListener("online", online);
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
      removeEventListener("offline", offline);
      removeEventListener("online", online);
    };
  }, [id, attempt]);

  return { snapshot, connection, chat, leaderboard, error, retry: () => setAttempt((n) => n + 1) };
}
