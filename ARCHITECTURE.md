# Architecture

```mermaid
flowchart LR
  Sim[Ball simulator] --> Match
  Match -->|1. store| DB[(Postgres)]
  Match -->|2. send| Hub[WebSocket hub]
  Match -->|3. later| AI[Commentary, moderation, Ask]
  AI --> LLM[(AI provider)]
  AI --> Hub
  Hub --> Fans[Every fan's browser]
  Fans -->|login, match, missed balls| API[Express API]
  API --> DB
  API --> Match
  API --> AI
```

One Node process runs everything. `shared/cricket.ts` holds the scoring rules and is used by both the server and the browser.

## Data model

- `users`: email (unique), name, password hash (scrypt with a salt per user), role.
- `balls`: one row per delivery, primary key `(match_id, seq)`. `data` is the exact message fans receive.
- `predictions`: primary key `(match_id, game, innings, over, user_id)`, so a fan cannot predict an over twice.
- `chat`: only messages that passed moderation.

The score is not stored separately. It is always rebuilt by applying the balls in order, so it cannot disagree with them.

`seq` never resets. The demo match loops, so each ball also carries `game`: over 3 of game 7 is different from over 3 of game 8.

## How a reconnecting fan gets missed balls

1. The browser remembers the `seq` of the last ball it applied.
2. It reconnects with `since=<seq>`, waiting a little longer after each failure.
3. The server sends every later ball from memory, then adds the fan to the live room.
4. Steps in 3 happen with no `await` between them. Node runs them as one unit, so a new ball cannot slip in between.
5. The browser ignores a `seq` it already has. If it sees a gap, it loads the match again.

## How predictions stay fair

- The server compares the over with its own copy of the match. An over locks at its first ball, even if that ball is a wide.
- Two requests at the same instant cannot both succeed, because the primary key allows one row.
- After each over, the server gives points to every finished over that has none. Doing this twice changes nothing, so it also repairs itself after a restart.
- If an innings ends before a predicted over, that prediction gets 0.

## How the AI is stopped from inventing stats

- **Ask the match:** the AI never writes the answer. It only picks a lookup from a fixed list, such as `top_scorer`. Our code reads the numbers from the match and writes the sentence. Anything outside the list is refused.
- **Commentary:** the AI gets only the ball's data. Each line is then checked: a number, player or claim that is not in that ball fails it, and a plain line made by code is used.
- **Player names are invented,** so the model has no remembered statistics to add.
- **Commentary comes after the ball.** The ball is sent first, so a slow AI cannot delay the score. Balls are grouped into one request to stay inside free limits.
- **If the AI is down,** commentary uses plain lines, Ask uses simple keyword rules, and chat uses a word list.

The commentary check looks at numbers, names and key cricket words. It cannot catch every untrue phrase.

## Trade-offs

| Choice | Why | Cost |
|---|---|---|
| Store a ball before sending it | A fan never sees a ball that is later lost | The feed waits for one insert |
| Replay from memory, not the database | 50 fans reconnecting together cause no queries | Memory holds about 20 games |
| Keep only the last 20 games (about 2 hours) | The demo makes about 31,000 balls a day and would fill a small database | `since` cannot reach further back |
| Drop a fan who reads too slowly | One bad connection cannot use up the server's memory | They reconnect and replay |
| Pause the demo after 10 minutes with nobody using it | Bowling all month would use up a free database plan | After a quiet period the first new ball takes up to 3 seconds |
| Allow chat on the word list alone when the AI is down | An outage does not silence the chat | Some subtle abuse gets through |
| Read the role from the database on each request | Removing an admin works at once | One small query |
| Invented player names | An AI model cannot mix in real statistics it remembers | Less familiar to fans |

## What breaks first at 100,000 fans

The single process that sends the balls. Every ball becomes 100,000 sends from one CPU core, so the last fans would get it late, and open connections would use a lot of memory.

The next step is several hub servers behind a load balancer. One process bowls and publishes each ball through Redis, and each hub sends it to its own fans and keeps its own copy for replay. After that, the risk is everyone reconnecting at once, which the random reconnect delay spreads out.
