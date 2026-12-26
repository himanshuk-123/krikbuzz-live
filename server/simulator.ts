import {
  applyDelivery, createGame, currentInnings, isLegal, scoreOf, totalRuns,
  type Ball, type Delivery, type GameState, type WicketKind,
} from "../shared/cricket.ts";

type Outcome = Pick<Delivery, "batRuns" | "extra"> & { out?: true };

// [chance, outcome]. The chances add up to 1.
const OUTCOMES: [number, Outcome][] = [
  [0.33, { batRuns: 0, extra: null }],
  [0.32, { batRuns: 1, extra: null }],
  [0.08, { batRuns: 2, extra: null }],
  [0.01, { batRuns: 3, extra: null }],
  [0.11, { batRuns: 4, extra: null }],
  [0.05, { batRuns: 6, extra: null }],
  [0.06, { batRuns: 0, extra: null, out: true }],
  [0.02, { batRuns: 0, extra: { kind: "wide", runs: 1 } }],
  [0.01, { batRuns: 0, extra: { kind: "noball", runs: 1 } }],
  [0.005, { batRuns: 0, extra: { kind: "bye", runs: 1 } }],
  [0.005, { batRuns: 0, extra: { kind: "legbye", runs: 1 } }],
];
const WICKETS: WicketKind[] = ["caught", "caught", "caught", "bowled", "bowled", "lbw", "run out", "stumped"];

function pickOutcome(random: () => number): Outcome {
  let left = random();
  for (const [chance, outcome] of OUTCOMES) if ((left -= chance) < 0) return outcome;
  return OUTCOMES[0]![1];
}

/** Bowls one ball. When a game has a result, this starts the next one. */
export function nextBall(matchId: string, before: GameState, random: () => number = Math.random): Ball {
  const state = before.result ? createGame(before.teams, before.game + 1, before.seq) : before;
  const inn = currentInnings(state);
  const over = Math.floor(inn.legalBalls / 6) + 1;
  // The last five players bowl in turn: two overs each, never two in a row.
  const bowler = state.teams[inn.batting === 0 ? 1 : 0].players[6 + ((over - 1) % 5)]!;
  const { out, batRuns, extra } = pickOutcome(random);
  const delivery: Delivery = {
    game: state.game, innings: inn.number, over, ball: (inn.legalBalls % 6) + 1,
    batter: inn.striker, nonStriker: inn.nonStriker, bowler, batRuns, extra,
    wicket: out ? { kind: WICKETS[Math.floor(random() * WICKETS.length)]!, player: inn.striker } : null,
  };
  const seq = before.seq + 1;
  const after = applyDelivery(state, delivery, seq);
  return {
    type: "ball", matchId, seq, ...delivery,
    runs: totalRuns(delivery), legal: isLegal(delivery),
    score: scoreOf(after, after.innings[inn.number - 1]!),
    at: new Date().toISOString(),
  };
}
