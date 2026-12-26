import { currentInnings, OVERS_PER_INNINGS, type Ball, type GameState } from "./cricket.ts";

export const BUCKETS = ["0-5", "6-10", "11+"] as const;
export type Bucket = (typeof BUCKETS)[number];
export type LeaderboardRow = { rank: number; userId: string; name: string; points: number; correct: number };
export type Prediction = { game: number; innings: number; over: number; bucket: Bucket; runs: number | null; points: number | null };

export const bucketOf = (runs: number): Bucket => (runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+");

/** 10 for the right bucket, 3 for the one beside it, otherwise 0. */
export function pointsFor(bucket: Bucket, runs: number): number {
  const distance = Math.abs(BUCKETS.indexOf(bucket) - BUCKETS.indexOf(bucketOf(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

/** The newest over that has started in the current innings; 0 before its first ball. */
export function startedOver(state: GameState, last: Ball | undefined): number {
  return last && last.game === state.game && last.innings === currentInnings(state).number ? last.over : 0;
}

export function isOpen(state: GameState, last: Ball | undefined, innings: number, over: number): boolean {
  const now = currentInnings(state).number;
  return !state.result && (innings > now || (innings === now && over > startedOver(state, last)));
}

/** The over fans can predict now, or null while the last over of a match is on. */
export function nextOver(state: GameState, last: Ball | undefined): { innings: 1 | 2; over: number } | null {
  if (state.result) return null;
  const innings = currentInnings(state).number;
  const over = startedOver(state, last) + 1;
  if (over <= OVERS_PER_INNINGS) return { innings, over };
  return innings === 1 ? { innings: 2, over: 1 } : null;
}
