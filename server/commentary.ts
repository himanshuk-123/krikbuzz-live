import { z } from "zod";
import type { Ball, Commentary, Teams } from "../shared/cricket.ts";
import type { Llm } from "./llm.ts";
import type { Match } from "./match.ts";

const MAX_BATCH = 12;

const PROMPT = `You write live cricket commentary. You get a JSON list of balls.
Write one lively line, at most 18 words, for each ball.
Use only facts in that ball's data. Never mention a shot, a fielder, a field position, the weather, a record or a statistic that is not in the data.
Reply with JSON only: {"lines":[{"seq":<seq>,"text":"<line>"}]}`;

const reply = z.object({ lines: z.array(z.object({ seq: z.number(), text: z.string() })) });

/** A plain line made by code. Used when the AI is slow, over its limit, or says something untrue. */
export function plainLine(ball: Ball): string {
  const { batter, bowler, score } = ball;
  const pick = (...lines: string[]) => lines[ball.seq % lines.length]!;
  const total = `${score.battingTeam} ${score.runs}/${score.wickets}`;
  if (ball.wicket) return pick(`${batter} is gone, ${ball.wicket.kind}! ${total}.`, `Wicket! ${batter} has to walk back, ${ball.wicket.kind}. ${total}.`);
  if (ball.extra) {
    const kind = { wide: "wide", noball: "no-ball", bye: "bye", legbye: "leg bye" }[ball.extra.kind];
    return `${bowler} to ${batter}, and it's a ${kind}. ${total}.`;
  }
  if (ball.batRuns === 6) return pick(`Six! ${batter} sends ${bowler} all the way.`, `That's huge from ${batter}. Six more, ${total}.`);
  if (ball.batRuns === 4) return pick(`Four! ${batter} finds the rope off ${bowler}.`, `${batter} gets four. ${total}.`);
  if (ball.batRuns === 0) return pick(`No run. ${bowler} keeps ${batter} quiet.`, `Dot ball from ${bowler}.`, `${batter} can't score off that one.`);
  return pick(`${batter} takes ${ball.batRuns} off ${bowler}.`, `${ball.batRuns} to ${batter}. ${total}.`);
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** Checks an AI line against the ball. Any number, name or claim we cannot confirm fails it. */
export function isGrounded(text: string, ball: Ball, teams: Teams): boolean {
  if (text.length < 5 || text.length > 180) return false;
  const { score } = ball;
  const allowed = new Set([ball.batRuns, ball.runs, ball.over, ball.ball, score.runs, score.wickets, score.target].map(String));
  allowed.add(score.overs).add(`${ball.over - 1}.${ball.ball}`).add(String(score.runRate));
  if ((text.match(/\d+(\.\d+)?/g) ?? []).some((number) => !allowed.has(number))) return false;

  const words: string[] = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const has = (...list: string[]) => list.some((word) => words.includes(word));
  if (has("four", "fours") && ball.batRuns !== 4) return false;
  if (has("six", "sixes", "maximum") && ball.batRuns !== 6) return false;
  if (has("boundary") && ball.batRuns < 4) return false;
  if (has("wicket", "dismissed", "bowled", "caught", "lbw", "stumped") && !ball.wicket) return false;
  if (has("wide") && ball.extra?.kind !== "wide") return false;
  if (has("fifty", "hundred", "century", "duck", "maiden", "record", "career", "hat", "consecutive", "partnership")) return false;
  // "one" is left out because "that one" is ordinary English.
  if (NUMBER_WORDS.some((word, n) => ![1, 4, 6].includes(n) && words.includes(word) && !allowed.has(String(n)))) return false;

  const present = [ball.batter, ball.nonStriker, ball.bowler];
  const presentNames = new Set(present.flatMap((name) => name.split(" ")));
  const others = teams.flatMap((team) => team.players).filter((name) => !present.includes(name)).flatMap((name) => name.split(" "));
  const capitalised = new Set(text.match(/\b[A-Z][a-z]+/g) ?? []);
  return !others.some((name) => capitalised.has(name) && !presentNames.has(name));
}

/**
 * Adds a line to every ball after it has already been sent, so AI can never delay
 * the score. Balls are grouped, which keeps us inside the provider's free limits.
 */
export class Commentator {
  private waiting: Ball[] = [];
  private timer: NodeJS.Timeout | undefined;
  private lastRun = 0;
  private running: Promise<void> = Promise.resolve();

  constructor(
    private match: Match,
    private llm: Llm | null,
    private gapMs: number,
    private hasFans: () => boolean,
    private publish: (lines: Commentary[]) => void,
  ) {
    match.listeners.push(({ ball }) => this.add(ball));
  }

  private add(ball: Ball) {
    this.waiting.push(ball);
    this.timer ??= setTimeout(() => {
      this.running = this.write().catch((error) => console.error("commentary failed:", error));
    }, this.llm ? Math.max(0, this.lastRun + this.gapMs - Date.now()) : 0);
  }

  private async write() {
    this.lastRun = Date.now();
    this.timer = undefined;
    const balls = this.waiting.splice(0);
    const fromAi = this.llm && this.hasFans() ? await this.askAi(balls.slice(-MAX_BATCH)) : new Map<number, string>();
    const lines = balls.map((ball): Commentary => {
      const text = fromAi.get(ball.seq);
      return text ? { seq: ball.seq, text, source: "ai" } : { seq: ball.seq, text: plainLine(ball), source: "plain" };
    });
    await this.match.addCommentary(lines);
    this.publish(lines);
  }

  private async askAi(balls: Ball[]): Promise<Map<number, string>> {
    const result = new Map<number, string>();
    try {
      const facts = balls.map(({ seq, over, ball, batter, bowler, batRuns, extra, wicket, score }) =>
        ({ seq, over, ball, batter, bowler, batRuns, extra, wicket, team: score.battingTeam, score: `${score.runs}/${score.wickets}` }));
      const { lines } = reply.parse(await this.llm!({ system: PROMPT, user: JSON.stringify(facts), timeoutMs: 8000 }));
      for (const line of lines) {
        const ball = balls.find((b) => b.seq === line.seq);
        if (ball && isGrounded(line.text, ball, this.match.state.teams)) result.set(ball.seq, line.text);
      }
    } catch (error) {
      console.warn("AI commentary skipped:", (error as Error).message);
    }
    return result;
  }

  async stop() {
    clearTimeout(this.timer);
    await this.running;
  }
}
