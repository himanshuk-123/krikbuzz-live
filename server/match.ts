import { applyDelivery, createGame, type Ball, type Commentary, type GameState, type Teams } from "../shared/cricket.ts";
import { isDuplicate, type Db } from "./db.ts";
import { nextBall } from "./simulator.ts";

/** One stored ball, with its JSON made once and reused for every fan. */
export type LogEntry = { ball: Ball; json: string };

/**
 * Runs one match. The database is the source of truth; `log` is a copy in
 * memory, so replaying missed balls never needs a query.
 */
export class Match {
  state: GameState;
  log: LogEntry[] = [];
  readonly listeners: ((entry: LogEntry) => void)[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(readonly id: string, readonly title: string, teams: Teams, private db: Db,
    private keepGames = 20) { // about two hours of the demo match
    this.state = createGame(teams, 1);
  }

  /** Reads stored balls we do not have yet. This also rebuilds the score after a restart. */
  async load() {
    const { rows } = await this.db.query<{ data: Ball }>(
      "SELECT data FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq", [this.id, this.state.seq]);
    for (const row of rows) this.accept(row.data);
  }

  since(seq: number): LogEntry[] {
    const first = this.log[0]?.ball.seq ?? 1;
    return this.log.slice(Math.max(0, seq + 1 - first)); // seq has no gaps, so the position is known
  }

  /** Bowls one ball. Calls wait in line, so two can never use the same seq. */
  bowl(): Promise<Ball> {
    const result = this.queue.then(() => this.bowlNow());
    this.queue = result.catch(() => {});
    return result;
  }

  private async bowlNow(): Promise<Ball> {
    for (let attempt = 1; ; attempt++) {
      const ball = nextBall(this.id, this.state);
      try {
        // Store first, send second: a fan never sees a ball that could be lost.
        await this.db.query("INSERT INTO balls (match_id, seq, game, data) VALUES ($1, $2, $3, $4)",
          [this.id, ball.seq, ball.game, JSON.stringify(ball)]);
      } catch (error) {
        if (!isDuplicate(error) || attempt === 3) throw error;
        await this.load(); // this seq is already stored (e.g. by the old server during a deploy)
        continue;
      }
      const newGame = ball.game !== this.state.game;
      this.accept(ball);
      if (newGame) this.prune().catch((error) => console.error("prune failed:", error));
      return ball;
    }
  }

  private accept(ball: Ball) {
    this.state = applyDelivery(this.state, ball, ball.seq);
    const entry = { ball, json: JSON.stringify(ball) };
    this.log.push(entry);
    for (const listener of this.listeners) listener(entry);
  }

  /** Stores commentary with its balls, so a fan who reconnects gets it too. */
  async addCommentary(lines: Commentary[]) {
    const bySeq = new Map(lines.map(({ seq, text, source }) => [seq, { text, source }]));
    for (const entry of this.log) {
      const commentary = bySeq.get(entry.ball.seq);
      if (!commentary) continue;
      entry.ball = { ...entry.ball, commentary };
      entry.json = JSON.stringify(entry.ball);
    }
    await this.db.query(
      `UPDATE balls b SET data = b.data || jsonb_build_object('commentary', jsonb_build_object('text', v.text, 'source', v.source))
       FROM unnest($2::int[], $3::text[], $4::text[]) AS v (seq, text, source) WHERE b.match_id = $1 AND b.seq = v.seq`,
      [this.id, lines.map((l) => l.seq), lines.map((l) => l.text), lines.map((l) => l.source)]);
  }

  private async prune() {
    const oldest = this.state.game - this.keepGames;
    this.log = this.log.filter((entry) => entry.ball.game > oldest);
    await this.db.query("DELETE FROM balls WHERE match_id = $1 AND game <= $2", [this.id, oldest]);
  }

  /** Bowls forever at a steady pace, except while paused. A failed ball is logged and tried again. */
  start(intervalMs: number, isPaused: () => boolean) {
    let due = Date.now() + intervalMs;
    const tick = async () => {
      if (!isPaused()) await this.bowl().catch((error) => console.error(`${this.id}: ball failed:`, error));
      due = Math.max(due + intervalMs, Date.now());
      if (!this.stopped) this.timer = setTimeout(tick, due - Date.now());
    };
    this.timer = setTimeout(tick, intervalMs);
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.queue;
  }
}
