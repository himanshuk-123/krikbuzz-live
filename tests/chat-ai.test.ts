import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matchRules, lookUp } from "../server/ask.ts";
import { isGrounded, plainLine } from "../server/commentary.ts";
import type { LlmRequest } from "../server/llm.ts";
import { hasBlockedWord } from "../server/moderation.ts";
import { startApp, until } from "./helpers.ts";

// A stand-in for the AI, so these tests are free, fast and give the same result every time.
let ai: (request: LlmRequest) => Promise<unknown>;
let writer: (request: LlmRequest) => Promise<unknown>;
let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => {
  ai = async () => ({ allow: true });
  writer = async () => { throw new Error("off"); };
  t = await startApp({ llm: (r) => ai(r), commentaryLlm: (r) => writer(r) });
  await t.simulate(40);
}, 30_000);
afterAll(() => t.close());

const match = () => t.app.matches.get("demo")!;
const chat = (text: string, token?: string) => t.call("POST", "/api/matches/demo/chat", { text }, token);
const ask = async (question: string) => (await t.call("POST", "/api/matches/demo/ask", { question })).body;

describe("chat", () => {
  it("reaches other fans live and is stored", async () => {
    const other = t.connect("matchId=demo");
    await other.opened;
    expect((await chat("hello")).status).toBe(401);
    expect((await chat("What a shot!", await t.fan("Asha"))).status).toBe(201);
    await until(() => other.messages.some((m) => m.type === "chat" && m.text === "What a shot!" && m.name === "Asha"));
    expect((await t.call("GET", "/api/matches/demo/chat")).body.messages.at(-1)).toMatchObject({ text: "What a shot!", name: "Asha" });
    other.ws.close();
  });
  it("stops the 6th message in 10 seconds, but only for that fan", async () => {
    const token = await t.fan();
    const sent = await Promise.all(Array.from({ length: 6 }, (_, i) => chat(`go ${i}`, token)));
    expect(sent.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 429]);
    expect((await chat("hi", await t.fan())).status).toBe(201);
  });
  it("blocks abuse with 422 and never shows or stores it", async () => {
    const token = await t.fan();
    expect((await chat("you are a b1tch", token)).status).toBe(422); // word list
    ai = async () => ({ allow: false });
    expect((await chat("subtle abuse", token)).status).toBe(422); // AI
    ai = async () => { throw new Error("down"); };
    expect((await chat("nice over", token)).status).toBe(201); // AI down: word list only
    const { rows } = await t.db.query("SELECT 1 FROM chat WHERE text IN ('you are a b1tch', 'subtle abuse')");
    expect(rows).toHaveLength(0);
  });
  it("sees through simple tricks without blocking normal words", () => {
    for (const text of ["f u c k this", "f.u.c.k", "fuuuck", "tu chutiya hai", "CHUT1YA", "go die"]) expect([text, hasBlockedWord(text)]).toEqual([text, true]);
    for (const text of ["What a class shot", "Pakistan and Scunthorpe", "5 wickets!", "a b c", "kya shot mara", "I am 100% sure"]) expect([text, hasBlockedWord(text)]).toEqual([text, false]);
  });
});

describe("Ask the match", () => {
  it("answers with stored numbers, whatever the AI says", async () => {
    ai = async () => ({ kind: "top_scorer", answer: "Kohli made 999" });
    const best = match().state.innings.flatMap((i) => i.batters).sort((a, b) => b.runs - a.runs)[0]!;
    const { answer } = await ask("who is the top scorer?");
    expect(answer).toContain(`${best.runs} run`);
    expect(answer).not.toContain("999");
  });
  it("refuses what the data cannot answer", async () => {
    ai = async () => ({ kind: "unsupported" });
    expect((await ask("Will it rain?")).refused).toBe(true);
    ai = async () => ({ kind: "player", player: "Virat Kohli" });
    expect(await ask("How many runs has Virat Kohli made?")).toMatchObject({ refused: true, answer: expect.not.stringMatching(/\d/) });
  });
  it("still works when the AI is down or replies with nonsense", async () => {
    for (const broken of [async () => { throw new Error("down"); }, async () => ({ kind: "hack" })]) {
      ai = broken;
      const { score } = match().log.at(-1)!.ball;
      if (match().state.innings.length === 1) expect((await ask("what is the score")).answer).toContain(`${score.runs}/${score.wickets}`);
      expect((await ask("Who is the top scorer?")).refused).toBe(false);
      expect((await ask("How many runs did Virat Kohli score?")).refused).toBe(true);
    }
  });
  it("has rules for common questions and an answer for every lookup", () => {
    const players = match().state.teams.flatMap((team) => team.players);
    const kind = (question: string) => matchRules(question, players, ["Mumbai"]).kind;
    expect(["Who is the top scorer?", "best bowler?", "what's the run rate", "how many sixes", "runs in over 2", "How is Mumbai's score", "tell me a joke"].map(kind))
      .toEqual(["top_scorer", "best_bowler", "run_rate", "boundaries", "over", "score", "unsupported"]);
    for (const k of ["score", "run_rate", "target", "result", "top_scorer", "best_bowler", "boundaries", "extras", "wickets", "batting_now", "last_ball"] as const)
      expect(lookUp(match(), { kind: k }).answer).toMatch(/\.$/);
    expect(lookUp(match(), { kind: "player", player: "Arnav" }).answer).toContain("Arnav Kelkar");
  });
});

describe("commentary", () => {
  it("rejects lines with numbers, names or claims that are not in the ball", () => {
    const ball = { ...match().log[0]!.ball, batRuns: 1, runs: 1, extra: null, wicket: null, batter: "Arnav Kelkar", nonStriker: "Rohan Bhide", bowler: "Armaan Gill" };
    const check = (text: string) => isGrounded(text, ball, match().state.teams);
    expect(check("Arnav Kelkar takes a quick single off Gill.")).toBe(true);
    for (const text of ["Kelkar moves to 87!", "What a six from Kelkar!", "Wicket! He's gone.", "Zaid Ansari takes a single.", "That's his fifty.", "Seven off the over now."]) expect([text, check(text)]).toEqual([text, false]);
  });
  it("every plain line passes the same check", () => {
    for (const { ball } of match().log) expect([plainLine(ball), isGrounded(plainLine(ball), ball, match().state.teams)]).toEqual([plainLine(ball), true]);
  });
  it("uses good AI lines, replaces bad ones, and gives every ball a line", async () => {
    const screen = t.connect("matchId=demo");
    await screen.opened;
    writer = async ({ user }) => ({ lines: JSON.parse(user).map((b: any, i: number) => ({ seq: b.seq, text: i % 2 ? "He now has 98765 runs!" : `${b.bowler} runs in to ${b.batter}.` })) });
    await t.simulate(12);
    await until(() => match().log.every((e) => e.ball.commentary));
    expect(match().log.map((e) => e.json).join()).not.toContain("98765");
    expect(match().log.some((e) => e.ball.commentary!.source === "ai")).toBe(true);
    await until(() => screen.messages.some((m) => m.type === "commentary"));
    const { rows } = await t.db.query<{ n: number }>("SELECT count(*)::int AS n FROM balls WHERE match_id = 'demo' AND NOT data ? 'commentary'");
    expect(rows[0]!.n).toBe(0);
    screen.ws.close();
  });
  it("never delays the score, even when the AI hangs", async () => {
    const screen = t.connect("matchId=demo");
    await screen.opened;
    let release = () => {};
    writer = () => new Promise((_, reject) => { release = () => reject(new Error("late")); });
    await t.simulate(20);
    await until(() => screen.balls.length === 20);
    expect(Math.max(...screen.balls.map((b) => b.delay))).toBeLessThan(1000);
    release();
    screen.ws.close();
  });
});
