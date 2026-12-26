import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ball } from "../shared/cricket.ts";
import { nextOver, pointsFor } from "../shared/predictions.ts";
import { startApp, until } from "./helpers.ts";

let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { t = await startApp(); }, 30_000);
afterAll(() => t.close());

const match = () => t.app.matches.get("demo")!;
const next = () => nextOver(match().state, match().log.at(-1)?.ball)!;
const predict = (token: string | undefined, body: object) => t.call("POST", "/api/matches/demo/predictions", body, token);

it("gives 10, 3 or 0 points, with the edges in the right bucket", () => {
  expect([5, 6, 10, 11].map((runs) => pointsFor("0-5", runs))).toEqual([10, 3, 3, 0]);
  expect([5, 6, 10, 11].map((runs) => pointsFor("6-10", runs))).toEqual([3, 10, 10, 3]);
  expect([5, 6, 10, 11].map((runs) => pointsFor("11+", runs))).toEqual([0, 3, 3, 10]);
});

describe("predicting", () => {
  it("needs a login and a real bucket", async () => {
    expect((await predict(undefined, { innings: 1, over: 2, bucket: "0-5" })).status).toBe(401);
    expect((await predict(await t.fan(), { innings: 1, over: 2, bucket: "7" })).status).toBe(400);
  });

  it("locks an over at its first ball, even when that ball is a wide", async () => {
    const token = await t.fan();
    await t.simulate(1);
    const { innings, over } = match().log.at(-1)!.ball;
    expect((await predict(token, { innings, over, bucket: "0-5" })).status).toBe(409);
    expect((await predict(token, { innings, over: over + 1, bucket: "0-5" })).status).toBe(201);
  });

  it("keeps one prediction when 10 arrive together", async () => {
    const token = await t.fan();
    const results = await Promise.all(Array.from({ length: 10 }, () => predict(token, { ...next(), bucket: "6-10" })));
    expect(results.map((r) => r.status).sort()).toEqual([201, ...Array(9).fill(409)]);
  });

  it("scores the over and sends the new leaderboard to fans", async () => {
    const screen = t.connect("matchId=demo");
    await screen.opened;
    const tokens = [await t.fan("Low"), await t.fan("Mid"), await t.fan("High")];
    const target = next();
    const game = match().state.game;
    const buckets = ["0-5", "6-10", "11+"] as const;
    for (const [i, token] of tokens.entries()) await predict(token, { ...target, bucket: buckets[i] });
    const mine = async (token: string) => (await t.call("GET", "/api/matches/demo/predictions", undefined, token)).body.predictions[0];
    await until(async () => (await t.simulate(1), (await mine(tokens[0]!)).points !== null));
    const runs = (match().log.map((e) => e.ball) as Ball[])
      .filter((b) => b.game === game && b.innings === target.innings && b.over === target.over)
      .reduce((sum, b) => sum + b.batRuns + (b.extra?.runs ?? 0), 0);
    for (const [i, token] of tokens.entries()) expect(await mine(token)).toMatchObject({ runs, points: pointsFor(buckets[i]!, runs) });
    const { leaderboard } = (await t.call("GET", "/api/matches/demo/leaderboard")).body;
    expect(leaderboard[0]).toMatchObject({ rank: 1, points: 10, correct: 1 });
    await until(() => screen.messages.some((m) => m.type === "leaderboard"));
    screen.ws.close();
  });

  it("never leaves a prediction unscored once its game is over", async () => {
    const token = await t.fan();
    const { game } = match().state;
    for (let over = next().over; over <= 10; over++) await predict(token, { innings: next().innings, over, bucket: "0-5" });
    while (match().state.game === game) await t.simulate(20);
    await until(async () => (await t.simulate(6), (await t.db.query("SELECT 1 FROM predictions WHERE points IS NULL AND game = $1", [game])).rows.length === 0));
  });
});
