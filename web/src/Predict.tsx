import { useEffect, useState } from "react";
import type { Ball, GameState } from "../../shared/cricket.ts";
import { BUCKETS, nextOver, startedOver, type Bucket, type LeaderboardRow, type Prediction } from "../../shared/predictions.ts";
import { api, type User } from "./api.ts";

type Props = { state: GameState; last: Ball | undefined; user: User | null; leaderboard: LeaderboardRow[] | null; onLogin: () => void };

export function Predict({ state, last, user, leaderboard, onLogin }: Props) {
  const [mine, setMine] = useState<Prediction[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const open = nextOver(state, last);
  const current = startedOver(state, last);
  const currentDone = last?.legal && last.ball === 6;
  const chosen = open && mine.find((p) => p.game === state.game && p.innings === open.innings && p.over === open.over);

  // A new leaderboard means an over was scored, so our own points may have changed too.
  useEffect(() => {
    if (!user) return setMine([]);
    let current = true;
    api<{ predictions: Prediction[] }>("/matches/demo/predictions").then((data) => current && setMine(data.predictions)).catch(() => {});
    return () => { current = false; };
  }, [user, leaderboard]);

  useEffect(() => setError(""), [open?.over, open?.innings]);

  async function choose(bucket: Bucket) {
    if (!user) return onLogin();
    setBusy(true);
    setError("");
    try {
      const { prediction } = await api<{ prediction: Prediction }>("/matches/demo/predictions", { ...open, bucket });
      setMine((list) => [prediction, ...list]);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="card predict">
        {open ? (
          <>
            {current > 0 && <p className="hint">Over {current} {currentDone ? "just ended" : "is on now"}.</p>}
            <h3 id="predict-title">How many runs in over {open.over}{open.innings === 2 && state.innings.length === 1 && " of the second innings"}?</h3>
            <div className="buckets" role="group" aria-labelledby="predict-title">
              {BUCKETS.map((bucket) => (
                <button key={bucket} aria-pressed={chosen?.bucket === bucket} disabled={busy || !!chosen} onClick={() => choose(bucket)}>{bucket}</button>
              ))}
            </div>
            <p role="status">{chosen ? `You picked ${chosen.bucket}. Points come when the over ends.` : user ? "Locks when the over starts." : "Log in to predict."}</p>
          </>
        ) : (
          <p>This is the last over. Predictions open again when the next match starts.</p>
        )}
        <p className="form-error" role="alert">{error}</p>
        <p className="hint">10 points for the right answer, 3 for the one next to it.</p>
      </section>

      {mine.some((p) => p.points !== null) && (
        <section className="card">
          <h3>Your last overs</h3>
          <table>
            <thead><tr><th scope="col">Over</th><th scope="col">You</th><th scope="col">Runs</th><th scope="col">Pts</th></tr></thead>
            <tbody>
              {mine.filter((p) => p.points !== null).slice(0, 5).map((p) => (
                <tr key={`${p.game}-${p.innings}-${p.over}`}>
                  <th scope="row">Over {p.over}<small>Innings {p.innings}</small></th><td>{p.bucket}</td><td>{p.runs ?? "–"}</td><td><b>{p.points}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card">
        <h3>Leaderboard</h3>
        {!leaderboard ? <p className="hint">Loading…</p> : leaderboard.length === 0 ? <p className="hint">No predictions yet. Yours could be first.</p> : (
          <table>
            <thead><tr><th scope="col">Fan</th><th scope="col">Right</th><th scope="col">Pts</th></tr></thead>
            <tbody>
              {leaderboard.slice(0, 20).map((row) => (
                <tr key={row.userId} className={row.userId === user?.id ? "me" : undefined}>
                  <th scope="row">{row.rank}. {row.name}{row.userId === user?.id && " (you)"}</th><td>{row.correct}</td><td><b>{row.points}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
