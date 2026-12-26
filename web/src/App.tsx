import { useEffect, useRef, useState } from "react";
import { BALLS_PER_INNINGS, currentInnings, formatOvers, scoreOf, type Ball, type GameState, type Innings } from "../../shared/cricket.ts";
import { api, getToken, setToken, type User } from "./api.ts";
import { Ask } from "./Ask.tsx";
import { AuthDialog } from "./AuthDialog.tsx";
import { Chat } from "./Chat.tsx";
import { Predict } from "./Predict.tsx";
import { useLiveMatch, type Connection } from "./useLiveMatch.ts";

const VIEWS = { feed: "Balls", card: "Card", predict: "Predict", chat: "Chat", ask: "Ask" };
type View = keyof typeof VIEWS;

export function App() {
  const { snapshot, connection, chat, leaderboard, error, retry } = useLiveMatch("demo");
  const [user, setUser] = useState<User | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [view, setView] = useState<View>("feed");

  const logOut = () => {
    setToken(null);
    setUser(null);
  };
  const logIn = () => setShowAuth(true);

  useEffect(() => {
    addEventListener("logged-out", logOut); // the server no longer accepts our token
    if (getToken()) api<{ user: User }>("/auth/me").then(({ user }) => setUser(user)).catch(() => {});
    return () => removeEventListener("logged-out", logOut);
  }, []);

  return (
    <>
      <header className="top">
        <h1>Krikbuzz <span>Live</span></h1>
        {user ? (
          <div className="who">
            <span>{user.name}{user.role === "admin" && " (admin)"}</span>
            <button onClick={logOut}>Log out</button>
          </div>
        ) : (
          <button onClick={logIn}>Log in</button>
        )}
      </header>
      {snapshot ? (
        <main>
          <Scoreboard title={snapshot.match.title} state={snapshot.state} recent={snapshot.recent} connection={connection} />
          <div className="switch" role="group" aria-label="Choose a view">
            {(Object.keys(VIEWS) as View[]).map((key) => (
              <button key={key} aria-pressed={view === key} onClick={() => setView(key)}>{VIEWS[key]}</button>
            ))}
          </div>
          {view === "feed" && <Feed balls={snapshot.recent} />}
          {view === "card" && <Scorecard state={snapshot.state} />}
          {view === "predict" && <Predict state={snapshot.state} last={snapshot.recent.at(-1)} user={user} leaderboard={leaderboard} onLogin={logIn} />}
          {view === "chat" && <Chat messages={chat} user={user} onLogin={logIn} />}
          {view === "ask" && <Ask />}
        </main>
      ) : error ? (
        <main className="notice" role="alert">
          <h2>The match didn't load</h2>
          <p>{error}</p>
          <button className="primary" onClick={retry}>Try again</button>
        </main>
      ) : (
        <main aria-busy="true">
          <p className="visually-hidden" role="status">Loading the match</p>
          <div className="skeleton board-skeleton" />
          {[1, 2, 3, 4, 5].map((n) => <div key={n} className="skeleton row-skeleton" />)}
        </main>
      )}
      {showAuth && <AuthDialog onClose={() => setShowAuth(false)} onUser={setUser} />}
    </>
  );
}

const CONNECTION_TEXT: Record<Connection, string> = { connecting: "Connecting…", live: "Live", reconnecting: "Reconnecting…", offline: "Offline, saved score" };

function Scoreboard({ title, state, recent, connection }: { title: string; state: GameState; recent: Ball[]; connection: Connection }) {
  const inn = currentInnings(state);
  const score = scoreOf(state, inn);
  const first = inn.number === 2 ? scoreOf(state, state.innings[0]!) : null;
  const last = recent.at(-1);
  const overBalls = recent.filter((b) => b.game === last?.game && b.innings === last.innings && b.over === last.over);
  const bowler = last && last.game === state.game && last.innings === inn.number ? inn.bowlers.find((b) => b.name === last.bowler) : undefined;
  const ballsLeft = BALLS_PER_INNINGS - inn.legalBalls;

  return (
    <section className="board" aria-label="Scoreboard">
      <div className="board-head">
        <h2>{title}</h2>
        <span className={`connection ${connection}`} role="status">{CONNECTION_TEXT[connection]}</span>
      </div>
      <div className="score">
        <span className="team">{score.battingTeam}</span>
        <strong>{score.runs}<i>/</i>{score.wickets}</strong>
        <dl>
          <div><dt>Overs</dt><dd>{score.overs}</dd></div>
          <div><dt>Run rate</dt><dd>{score.runRate.toFixed(2)}</dd></div>
        </dl>
      </div>
      <p className="situation">
        {state.result ?? (first
          ? `Need ${score.target! - score.runs} from ${ballsLeft} balls. ${first.battingTeam} made ${first.runs}/${first.wickets}.`
          : `First innings, ${ballsLeft} balls left`)}
      </p>
      <ol className="over" aria-label={last ? `Over ${last.over}` : "This over"}>
        {overBalls.map((ball) => <li key={ball.seq}><BallMark ball={ball} /></li>)}
      </ol>
      <div className="players">
        {[inn.striker, inn.nonStriker].map((name, i) => {
          const b = inn.batters.find((line) => line.name === name);
          return <p key={name}><span>{name}{i === 0 && <abbr title="on strike">*</abbr>}</span><b>{b?.runs ?? 0} <small>({b?.balls ?? 0})</small></b></p>;
        })}
        <p className="bowling">
          <span>{bowler?.name ?? "New bowler"}</span>
          <b>{bowler ? <>{bowler.wickets}/{bowler.runs} <small>({formatOvers(bowler.legalBalls)})</small></> : "–"}</b>
        </p>
      </div>
    </section>
  );
}

const EXTRA_SHORT = { wide: "wd", noball: "nb", bye: "b", legbye: "lb" };
const EXTRA_LONG = { wide: "wide", noball: "no-ball", bye: "bye", legbye: "leg bye" };

function describe(ball: Ball): string {
  if (ball.wicket) return `Wicket! ${ball.wicket.player} is out, ${ball.wicket.kind}`;
  if (ball.extra) return `${ball.runs} ${EXTRA_LONG[ball.extra.kind]}`;
  if (ball.batRuns === 0) return "No run";
  if (ball.batRuns === 4) return "Four";
  if (ball.batRuns === 6) return "Six";
  return ball.batRuns === 1 ? "1 run" : `${ball.batRuns} runs`;
}

function BallMark({ ball }: { ball: Ball }) {
  const kind = ball.wicket ? "wicket" : ball.batRuns >= 4 ? "boundary" : "";
  const text = ball.wicket ? "W" : ball.extra ? `${ball.runs}${EXTRA_SHORT[ball.extra.kind]}` : ball.runs === 0 ? "·" : ball.runs;
  return <span className={`mark ${kind}`} role="img" aria-label={describe(ball)}>{text}</span>;
}

function Feed({ balls }: { balls: Ball[] }) {
  const last = balls.at(-1);
  const wicket = balls.findLast((b) => b.wicket);
  const announced = useRef(wicket?.seq ?? 0);
  const news = wicket && wicket.seq > announced.current ? `${describe(wicket)}. ${wicket.score.runs} for ${wicket.score.wickets}` : "";
  if (!last) return <p className="notice">No balls yet. The feed starts with the first delivery.</p>;
  return (
    <section aria-label="Ball by ball">
      {/* A ball every 3 seconds is too much to read aloud, so only wickets are announced. */}
      <p className="visually-hidden" role="status">{news}</p>
      <ol className="feed">
        {balls.toReversed().map((ball) => (
          <li key={ball.seq} className={ball.wicket ? "is-wicket" : undefined}>
            <span className="when">{ball.over - 1}.{ball.ball}</span>
            <BallMark ball={ball} />
            <p><b>{describe(ball)}</b><span>{ball.commentary?.text ?? `${ball.bowler} to ${ball.batter}`}</span></p>
            <span className="total">{ball.score.battingTeam} {ball.score.runs}/{ball.score.wickets}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Scorecard({ state }: { state: GameState }) {
  return <>{state.innings.toReversed().map((inn) => <InningsCard key={inn.number} state={state} inn={inn} />)}</>;
}

function InningsCard({ state, inn }: { state: GameState; inn: Innings }) {
  const score = scoreOf(state, inn);
  return (
    <section className="card">
      <h3>{state.teams[inn.batting].name} <span>{score.runs}/{score.wickets} ({score.overs})</span></h3>
      <table>
        <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
        <tbody>
          {inn.batters.map((b) => (
            <tr key={b.name}><th scope="row">{b.name}<small>{b.out ?? "not out"}</small></th><td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td></tr>
          ))}
          <tr><th scope="row">Extras</th><td><b>{inn.extras}</b></td><td /><td /><td /></tr>
        </tbody>
      </table>
      {inn.bowlers.length > 0 && (
        <table>
          <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th></tr></thead>
          <tbody>
            {inn.bowlers.map((b) => (
              <tr key={b.name}><th scope="row">{b.name}</th><td>{formatOvers(b.legalBalls)}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td></tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
