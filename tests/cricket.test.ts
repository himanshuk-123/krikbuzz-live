import { describe, expect, it } from "vitest";
import { applyDelivery, createGame, currentInnings, formatOvers, runRate, type Ball, type Delivery, type GameState } from "../shared/cricket.ts";
import { nextBall } from "../server/simulator.ts";
import { MATCHES } from "../server/teams.ts";

const teams = MATCHES[0]!.teams;
const play = (state: GameState, change: Partial<Delivery>) => {
  const inn = currentInnings(state);
  return applyDelivery(state, {
    game: 1, innings: inn.number, over: 1, ball: 1, batter: inn.striker, nonStriker: inn.nonStriker,
    bowler: "Bowler", batRuns: 0, extra: null, wicket: null, ...change,
  }, state.seq + 1);
};
const start = () => createGame(teams, 1);
const [first, second, third] = teams[0].players as [string, string, string];

describe("scoring rules", () => {
  it("counts a wide as a run but not as a ball", () => {
    const inn = currentInnings(play(start(), { extra: { kind: "wide", runs: 1 } }));
    expect(inn).toMatchObject({ runs: 1, extras: 1, legalBalls: 0, striker: first });
    expect(inn.batters[0]).toMatchObject({ runs: 0, balls: 0 });
    expect(inn.bowlers[0]).toMatchObject({ runs: 1, legalBalls: 0 });
  });
  it("counts a no-ball as faced by the batter but not as legal", () => {
    const inn = currentInnings(play(start(), { batRuns: 4, extra: { kind: "noball", runs: 1 } }));
    expect(inn).toMatchObject({ runs: 5, legalBalls: 0 });
    expect(inn.batters[0]).toMatchObject({ runs: 4, balls: 1, fours: 1 });
  });
  it("does not charge byes to the bowler", () => {
    const inn = currentInnings(play(start(), { extra: { kind: "bye", runs: 1 } }));
    expect(inn).toMatchObject({ runs: 1, legalBalls: 1, striker: second });
    expect(inn.bowlers[0]).toMatchObject({ runs: 0, legalBalls: 1 });
  });
  it("changes strike on odd runs and at the end of the over", () => {
    let state = play(start(), { batRuns: 1 });
    expect(currentInnings(state).striker).toBe(second);
    for (let i = 0; i < 5; i++) state = play(state, {});
    expect(currentInnings(state).striker).toBe(first);
  });
  it("brings in the next batter and credits the bowler, except for a run out", () => {
    const bowled = currentInnings(play(start(), { wicket: { kind: "bowled", player: first } }));
    expect(bowled).toMatchObject({ wickets: 1, striker: third });
    expect(bowled.bowlers[0]!.wickets).toBe(1);
    const runOut = currentInnings(play(start(), { wicket: { kind: "run out", player: first } }));
    expect(runOut.bowlers[0]!.wickets).toBe(0);
  });
  it("formats overs and run rate from legal balls", () => {
    expect([formatOvers(0), formatOvers(5), formatOvers(6), formatOvers(27)]).toEqual(["0.0", "0.5", "1.0", "4.3"]);
    expect([runRate(0, 0), runRate(10, 6), runRate(50, 27)]).toEqual([0, 10, 11.11]);
  });
  it("ends the match as soon as the target is reached", () => {
    let state = start();
    for (let i = 0; i < 10; i++) state = play(state, { wicket: { kind: "bowled", player: "x" } });
    expect(currentInnings(state)).toMatchObject({ number: 2, target: 1 });
    state = play(state, { batRuns: 4 });
    expect(state.result).toBe("Delhi Falcons won by 10 wickets");
  });
});

it("the simulator plays 60 valid games, checked by adding up the raw balls", () => {
  let state = start();
  let innings: Ball[] = [];
  while (state.game <= 60) {
    const ball = nextBall("demo", state);
    if (innings[0] && (innings[0].innings !== ball.innings || innings[0].game !== ball.game)) innings = [];
    innings.push(ball);
    expect(ball.seq).toBe(state.seq + 1);
    const legal = innings.filter((b) => b.extra?.kind !== "wide" && b.extra?.kind !== "noball").length;
    const runs = innings.reduce((sum, b) => sum + b.batRuns + (b.extra?.runs ?? 0), 0);
    const wickets = innings.filter((b) => b.wicket).length;
    expect(ball.score).toMatchObject({ runs, wickets, legalBalls: legal, overs: `${Math.floor(legal / 6)}.${legal % 6}` });
    expect(legal).toBeLessThanOrEqual(60);
    expect(wickets).toBeLessThanOrEqual(10);
    state = applyDelivery(state, ball, ball.seq);
    const card = state.innings[ball.innings - 1]!;
    expect(card.batters.reduce((sum, b) => sum + b.runs, 0) + card.extras).toBe(runs);
    expect(Math.max(...card.bowlers.map((b) => b.legalBalls))).toBeLessThanOrEqual(12);
  }
});
