import { expect, it } from "vitest";
import { openDb } from "../server/db.ts";
import { Match } from "../server/match.ts";
import { MATCHES } from "../server/teams.ts";

it("keeps only the newest games, in memory and in the database", async () => {
  const db = await openDb(undefined, "memory://");
  const match = new Match("demo", "", MATCHES[0]!.teams, db, 3);
  while (match.state.game < 6) await match.bowl();
  await match.bowl();
  expect(match.log[0]!.ball.game).toBe(4);
  const { rows } = await db.query<{ min: number }>("SELECT min(game) FROM balls");
  expect(rows[0]!.min).toBe(4);
  expect(match.since(match.state.seq - 2).map((e) => e.ball.seq)).toEqual([match.state.seq - 1, match.state.seq]);
  await db.close();
}, 30_000);
