// The rules of cricket as pure functions. The server and the browser both use
// this file, so the score a fan sees is computed exactly like the stored one.

export const OVERS_PER_INNINGS = 10;
export const BALLS_PER_INNINGS = OVERS_PER_INNINGS * 6;

export type Team = { name: string; short: string; players: string[] };
export type Teams = [Team, Team];
export type ExtraKind = "wide" | "noball" | "bye" | "legbye";
export type WicketKind = "bowled" | "caught" | "lbw" | "run out" | "stumped";

/** What happened on one delivery. */
export type Delivery = {
  game: number; // the demo match loops; each full match played is one game
  innings: 1 | 2;
  over: number; // starts at 1
  ball: number; // 1 to 6; a wide or no-ball does not move it on
  batter: string;
  nonStriker: string;
  bowler: string;
  batRuns: number;
  extra: { kind: ExtraKind; runs: number } | null;
  wicket: { kind: WicketKind; player: string } | null;
};

export type Score = {
  battingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
};

export type Commentary = { seq: number; text: string; source: "ai" | "plain" };
export type ChatMessage = { type: "chat"; id: number; matchId: string; userId: string; name: string; text: string; at: string };

/** The message stored in the database and sent to every fan. */
export type Ball = Delivery & {
  type: "ball";
  matchId: string;
  seq: number;
  runs: number; // batRuns + extras
  legal: boolean;
  score: Score; // the score after this ball
  at: string;
  commentary?: Omit<Commentary, "seq">; // added a little later
};

export type BatterLine = { name: string; runs: number; balls: number; fours: number; sixes: number; out: string | null };
export type BowlerLine = { name: string; legalBalls: number; runs: number; wickets: number };
export type Innings = {
  number: 1 | 2;
  batting: 0 | 1;
  runs: number;
  wickets: number;
  extras: number;
  legalBalls: number;
  target: number | null;
  batters: BatterLine[];
  bowlers: BowlerLine[];
  striker: string;
  nonStriker: string;
};
export type GameState = { teams: Teams; game: number; seq: number; innings: Innings[]; result: string | null };

export const isLegal = (d: Pick<Delivery, "extra">) => d.extra?.kind !== "wide" && d.extra?.kind !== "noball";
export const totalRuns = (d: Pick<Delivery, "extra" | "batRuns">) => d.batRuns + (d.extra?.runs ?? 0);
export const formatOvers = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
export const runRate = (runs: number, legalBalls: number) =>
  legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;

const newBatter = (name: string): BatterLine => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });

function openInnings(teams: Teams, number: 1 | 2, batting: 0 | 1, target: number | null): Innings {
  const [striker, nonStriker] = teams[batting].players as [string, string];
  return {
    number, batting, runs: 0, wickets: 0, extras: 0, legalBalls: 0, target,
    batters: [newBatter(striker), newBatter(nonStriker)], bowlers: [], striker, nonStriker,
  };
}

/** A fresh game. The teams take turns to bat first. */
export function createGame(teams: Teams, game: number, seq = 0): GameState {
  return { teams, game, seq, result: null, innings: [openInnings(teams, 1, game % 2 === 1 ? 0 : 1, null)] };
}

export const currentInnings = (state: GameState): Innings => state.innings[state.innings.length - 1]!;

export function scoreOf(state: GameState, innings: Innings): Score {
  return {
    battingTeam: state.teams[innings.batting].short,
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs: formatOvers(innings.legalBalls),
    runRate: runRate(innings.runs, innings.legalBalls),
    target: innings.target,
  };
}

/** Returns the state after one delivery. The input state is never changed. */
export function applyDelivery(before: GameState, d: Delivery, seq: number): GameState {
  const state = structuredClone(d.game === before.game ? before : createGame(before.teams, d.game));
  const inn = currentInnings(state);
  state.seq = seq;

  const legal = isLegal(d);
  const extraRuns = d.extra?.runs ?? 0;
  const batter = inn.batters.find((b) => b.name === d.batter)!;
  let bowler = inn.bowlers.find((b) => b.name === d.bowler);
  if (!bowler) inn.bowlers.push((bowler = { name: d.bowler, legalBalls: 0, runs: 0, wickets: 0 }));

  inn.runs += totalRuns(d);
  inn.extras += extraRuns;
  batter.runs += d.batRuns;
  if (d.batRuns === 4) batter.fours++;
  if (d.batRuns === 6) batter.sixes++;
  if (d.extra?.kind !== "wide") batter.balls++; // a no-ball counts as a ball faced, a wide does not
  if (d.extra?.kind !== "bye" && d.extra?.kind !== "legbye") bowler.runs += totalRuns(d); // byes are not the bowler's fault
  if (legal) {
    inn.legalBalls++;
    bowler.legalBalls++;
  }

  if (d.wicket) {
    inn.wickets++;
    batter.out = d.wicket.kind === "run out" ? "run out" : `${d.wicket.kind} b ${d.bowler}`;
    if (d.wicket.kind !== "run out") bowler.wickets++;
    const next = state.teams[inn.batting].players[inn.wickets + 1];
    if (next) {
      inn.batters.push(newBatter(next));
      inn.striker = next;
    }
  }

  // The batters change ends on odd runs, and again at the end of an over.
  // One run of a wide or no-ball is a penalty, so nobody ran for it.
  const ran = d.batRuns + (legal ? extraRuns : extraRuns - 1);
  const overDone = legal && inn.legalBalls % 6 === 0;
  if ((ran % 2 === 1) !== overDone) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];

  const chased = inn.target !== null && inn.runs >= inn.target;
  if (inn.wickets === 10 || inn.legalBalls === BALLS_PER_INNINGS || chased) {
    if (inn.number === 1) state.innings.push(openInnings(state.teams, 2, inn.batting === 0 ? 1 : 0, inn.runs + 1));
    else state.result = describeResult(state);
  }
  return state;
}

function describeResult(state: GameState): string {
  const [first, second] = state.innings as [Innings, Innings];
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (second.runs > first.runs) return `${state.teams[second.batting].name} won by ${plural(10 - second.wickets, "wicket")}`;
  if (second.runs < first.runs) return `${state.teams[first.batting].name} won by ${plural(first.runs - second.runs, "run")}`;
  return "Match tied";
}
