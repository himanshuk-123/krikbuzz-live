import { createConnection } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import type { Ball } from "../shared/cricket.ts";
import { range, startApp, until } from "./helpers.ts";

let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { t = await startApp(); }, 30_000);
afterAll(() => t.close());

it("reports health", async () => {
  expect(await t.call("GET", "/api/health")).toEqual({ status: 200, body: { status: "ok" } });
});

it("signs up and logs in, and never lets a fan choose a role", async () => {
  const fan = { email: "Fan@Example.test", password: "long-enough", name: "Fan" };
  const signup = await t.call("POST", "/api/auth/signup", { ...fan, role: "admin" });
  expect(signup.status).toBe(201);
  expect(signup.body.user).toEqual({ id: expect.any(String), email: "fan@example.test", name: "Fan", role: "fan" });
  expect((await t.call("POST", "/api/auth/signup", fan)).status).toBe(409);
  expect((await t.call("POST", "/api/auth/signup", { ...fan, email: "nope" })).status).toBe(400);
  const login = await t.call("POST", "/api/auth/login", fan);
  expect(login.body.user.role).toBe("fan");
  expect(JSON.stringify(login.body)).not.toContain("password_hash");
  expect((await t.call("GET", "/api/auth/me", undefined, login.body.token)).body.user.name).toBe("Fan");
  expect((await t.call("POST", "/api/matches/demo/simulate", {}, login.body.token)).status).toBe(403);
});

it("refuses missing and fake tokens", async () => {
  expect((await t.call("POST", "/api/matches/demo/simulate", {})).status).toBe(401);
  expect((await t.call("POST", "/api/matches/demo/simulate", {}, "fake")).status).toBe(401);
});

it("blocks password guessing after 10 wrong tries", async () => {
  const guess = { email: "victim@example.test", password: "wrong" };
  for (let i = 0; i < 10; i++) expect((await t.call("POST", "/api/auth/login", guess)).status).toBe(401);
  expect((await t.call("POST", "/api/auth/login", guess)).status).toBe(429);
});

it("returns every ball after since", async () => {
  await t.simulate(12);
  const all = (await t.call("GET", "/api/matches/demo/balls")).body.balls as Ball[];
  expect(all.map((b) => b.seq)).toEqual(range(1, all.length));
  const later = (await t.call("GET", "/api/matches/demo/balls?since=9")).body.balls as Ball[];
  expect(later).toEqual(all.slice(9));
  expect((await t.call("GET", "/api/matches/demo/balls?since=999999")).body.balls).toEqual([]);
  expect((await t.call("GET", "/api/matches/demo/balls?since=abc")).status).toBe(400);
  expect((await t.call("GET", "/api/matches/none/balls")).status).toBe(404);
});

it("replays missed balls in order while new balls are being bowled", async () => {
  await t.simulate(30);
  const bowling = t.simulate(60);
  const fans = [];
  for (let i = 0; i < 20; i++) {
    fans.push(t.connect("matchId=demo&since=7"));
    await new Promise((r) => setTimeout(r, 2));
  }
  await bowling;
  const last = t.app.matches.get("demo")!.state.seq;
  for (const fan of fans) {
    await until(() => fan.balls.at(-1)?.seq === last);
    expect(fan.balls.map((b) => b.seq)).toEqual(range(8, last));
    fan.ws.close();
  }
});

it("keeps matches apart and refuses an unknown match", async () => {
  const other = t.connect("matchId=exhibition&since=0");
  await other.opened;
  await t.simulate(3);
  await t.simulate(1, "exhibition");
  await until(() => other.balls.length > 0);
  expect(other.balls.map((b) => b.matchId)).toEqual(["exhibition"]);
  other.ws.close();
  await expect(t.connect("matchId=none").opened).rejects.toThrow("404");
});

it("survives a malformed WebSocket address", async () => {
  const socket = createConnection(t.port, "localhost");
  socket.write("GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
  const reply = await new Promise((resolve) => socket.once("data", (data) => resolve(String(data))));
  expect(reply).toContain("404");
  expect((await t.call("GET", "/api/health")).status).toBe(200);
});

it("sends every ball to 50 fans within 1 second", async () => {
  const from = t.app.matches.get("demo")!.state.seq;
  const fans = range(1, 50).map(() => t.connect("matchId=demo"));
  await Promise.all(fans.map((fan) => fan.opened));
  await t.simulate(20);
  for (const fan of fans) {
    await until(() => fan.balls.length === 20);
    expect(fan.balls.map((b) => b.seq)).toEqual(range(from + 1, from + 20));
    expect(Math.max(...fan.balls.map((b) => b.delay))).toBeLessThan(1000);
    fan.ws.close();
  }
});

it("continues from the same score after a restart, and when another server bowled", async () => {
  const before = t.app.matches.get("demo")!.state;
  const second = await createApp(t.options);
  const twin = second.matches.get("demo")!;
  expect(twin.state).toEqual(before);
  await twin.bowl();
  await t.app.matches.get("demo")!.bowl(); // the first server must notice the ball it did not bowl
  const seqs = (await t.db.query<{ seq: number }>("SELECT seq FROM balls WHERE match_id = 'demo' ORDER BY seq")).rows.map((r) => r.seq);
  expect(seqs).toEqual(range(1, before.seq + 2));
  expect(t.app.matches.get("demo")!.log.map((e) => e.ball.seq)).toEqual(seqs);
  await Promise.all([...second.matches.values()].map((m) => m.stop()));
});
