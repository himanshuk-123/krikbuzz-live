import { currentInnings } from "../shared/cricket.ts";
import { pointsFor, type Bucket, type LeaderboardRow, type Prediction } from "../shared/predictions.ts";
import type { Db } from "./db.ts";
import type { Match } from "./match.ts";

export async function savePrediction(db: Db, match: Match, userId: string, p: { innings: number; over: number; bucket: Bucket }) {
  // The primary key allows one row per fan per over, even for two requests at the same instant.
  const { rows } = await db.query<Prediction>(
    `INSERT INTO predictions (match_id, game, innings, over, user_id, bucket) VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING game, innings, over, bucket, runs, points`,
    [match.id, match.state.game, p.innings, p.over, userId, p.bucket]);
  return rows[0]!;
}

export async function myPredictions(db: Db, matchId: string, userId: string): Promise<Prediction[]> {
  return (await db.query<Prediction>(
    `SELECT game, innings, over, bucket, runs, points FROM predictions
     WHERE match_id = $1 AND user_id = $2 ORDER BY game DESC, innings DESC, over DESC LIMIT 10`, [matchId, userId])).rows;
}

export async function leaderboard(db: Db, matchId: string): Promise<LeaderboardRow[]> {
  const { rows } = await db.query<Omit<LeaderboardRow, "rank">>(
    `SELECT u.id AS "userId", u.name, coalesce(sum(p.points), 0)::int AS points, (count(*) FILTER (WHERE p.points = 10))::int AS correct
     FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.match_id = $1
     GROUP BY u.id ORDER BY points DESC, correct DESC, min(p.created_at) LIMIT 50`, [matchId]);
  return rows.map((row, i) => ({ rank: i + 1, ...row }));
}

/**
 * Gives points for every finished over that has none yet. Because it looks for
 * unscored rows, running it twice is safe and it catches up after a restart.
 */
export async function scorePredictions(db: Db, match: Match): Promise<boolean> {
  const { rows } = await db.query<{ game: number; innings: number; over: number }>(
    "SELECT DISTINCT game, innings, over FROM predictions WHERE match_id = $1 AND points IS NULL", [match.id]);
  let changed = false;
  for (const { game, innings, over } of rows) {
    const { state } = match;
    const balls = match.log.map((e) => e.ball).filter((b) => b.game === game && b.innings === innings && b.over === over);
    const last = balls.at(-1);
    const inningsOver = state.game > game || (state.game === game && (!!state.result || currentInnings(state).number > innings));
    if (!inningsOver && !(last?.legal && last.ball === 6)) continue;
    const runs = last ? balls.reduce((sum, b) => sum + b.runs, 0) : null; // null: the innings ended before this over
    const points = (bucket: Bucket) => (runs === null ? 0 : pointsFor(bucket, runs));
    await db.query(
      `UPDATE predictions SET runs = $5, points = CASE bucket WHEN '0-5' THEN $6::int WHEN '6-10' THEN $7::int ELSE $8::int END
       WHERE match_id = $1 AND game = $2 AND innings = $3 AND over = $4 AND points IS NULL`,
      [match.id, game, innings, over, runs, points("0-5"), points("6-10"), points("11+")]);
    changed = true;
  }
  return changed;
}
