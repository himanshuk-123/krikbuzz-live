// The judges' realtime test, against any address:
//   npx tsx scripts/loadtest.ts https://your-app.example
// Connects 50 fans for 30 seconds, then checks reconnect replay.
import WebSocket from "ws";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const FANS = 50;
const SECONDS = 30;
const open = (query: string) => {
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/ws?matchId=demo${query}`);
  const got = new Map<number, number>();
  const order: number[] = [];
  let firstDelay = 0;
  ws.on("message", (raw) => {
    const message = JSON.parse(String(raw));
    if (message.type !== "ball") return;
    order.push(message.seq);
    got.set(message.seq, Date.now());
    firstDelay = Math.max(firstDelay, Date.now() - Date.parse(message.at));
  });
  return { ws, got, order, delay: () => firstDelay, ready: new Promise<void>((ok, fail) => ws.once("open", ok).once("error", fail)) };
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const inOrder = (list: number[]) => list.every((seq, i) => i === 0 || seq === list[i - 1]! + 1);

const fans = Array.from({ length: FANS }, () => open(""));
await Promise.all(fans.map((fan) => fan.ready));
await wait(SECONDS * 1000);
const seqs = [...new Set(fans.flatMap((fan) => fan.order))].sort((a, b) => a - b).slice(1, -1); // ignore balls at the edges
const missed = fans.reduce((n, fan) => n + seqs.filter((seq) => !fan.got.has(seq)).length, 0);
const spread = Math.max(...seqs.map((seq) => { const times = fans.map((f) => f.got.get(seq)!); return Math.max(...times) - Math.min(...times); }));
const slowest = Math.max(...fans.map((fan) => fan.delay()));
fans.forEach((fan) => fan.ws.terminate());

const from = seqs.at(-1)! - 20;
const back = open(`&since=${from}`);
await back.ready;
await wait(7000);
back.ws.terminate();

const results: [string, boolean][] = [
  [`${seqs.length} balls in ${SECONDS}s (at least one every 3s)`, seqs.length >= SECONDS / 3 - 2],
  [`${missed} balls missed by ${FANS} fans`, missed === 0],
  [`slowest ball ${slowest} ms after it was bowled (depends on this computer's clock)`, slowest < 1000],
  [`first and last fan at most ${spread} ms apart`, spread < 1000],
  [`reconnect replayed ${back.order.length} balls from ${from + 1}, in order`, back.order[0] === from + 1 && back.order.length > 20 && inOrder(back.order)],
];
for (const [text, ok] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${text}`);
process.exit(results.every(([, ok]) => ok) ? 0 : 1);
