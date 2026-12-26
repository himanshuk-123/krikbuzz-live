# Krikbuzz Live

A live cricket match centre: ball-by-ball scores that update for every fan at once, and catch up after a lost connection.

Built for India AI Open, Round 2 (Full Stack Developer, Build).

**Live:** https://krikbuzz-live-rleq.onrender.com

**Test logins**

| Role | Email | Password |
|---|---|---|
| Admin | `admin@krikbuzz.test` | `admin@123` |
| Fan | Use "Create an account" in the app; no email check | |

## Run it

Needs Node 22 or newer. No database to install: without `DATABASE_URL` it uses an embedded Postgres saved in `.data/`.

```sh
npm install
cp .env.example .env    # set ADMIN_EMAIL and ADMIN_PASSWORD to get an admin
npm run build
npm start               # http://localhost:3000
```

To work on the screens, run `npm run dev` and `npm run dev:web` in two terminals.

## Check it

```sh
npm run typecheck
npm test
npx tsx scripts/loadtest.ts https://krikbuzz-live-rleq.onrender.com   # 50 fans for 30 seconds, then reconnect replay
```

## Put it online

`render.yaml` describes the server for Render. It needs a Postgres address in `DATABASE_URL`, and an AI key for AI commentary, AI moderation and AI understanding of questions. Every setting is listed in `.env.example`.

## Feature status

| Requirement | Status |
|---|---|
| M1 Sign up, log in, fan and admin roles | Done |
| M2 Live feed and scoreboard | Done |
| M3 Realtime and reconnect replay | Done; 50-fan check passes on the live link (26 Dec: no ball missed, slowest 379 ms) |
| M4 Predictions and leaderboard | Done |
| M5 Fan chat, rate limit, moderation | Done; checked live with real AI, in English and Hinglish |
| M6 AI commentary and "Ask the match" | Done; checked live with real AI |
| M7 Mobile UI, loading, empty and error states | Done |
| G1 Two hub servers with Redis | Not built |
| G2 Innings summary | Not built |
| Bonus: installable app with an offline scorecard | Done |

## API

| Call | Notes |
|---|---|
| `GET /api/health` | |
| `POST /api/auth/signup`, `POST /api/auth/login` | Return `{ token, user }` |
| `GET /api/auth/me` | Needs a token |
| `GET /api/matches`, `GET /api/matches/:id` | |
| `GET /api/matches/:id/balls?since=<seq>` | Every stored ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Missed balls first, then live. Without `since`, live only |
| `POST /api/matches/:id/predictions` | Needs a token. `{ innings, over, bucket }`. 409 if locked or already predicted |
| `GET /api/matches/:id/predictions` | Needs a token. Your last 10 |
| `GET /api/matches/:id/leaderboard` | |
| `POST /api/matches/:id/chat` | Needs a token. `{ text }`. 422 if abusive, 429 after 5 in 10 seconds |
| `GET /api/matches/:id/chat` | Last 50 messages |
| `POST /api/matches/:id/ask` | `{ question }` returns `{ answer, refused }` |
| `POST /api/matches/:id/simulate` | Admin only. Optional `{ "balls": 1-60 }` |

## AI usage log

| Date | Tool | Used for | How it was checked |
|---|---|---|---|
| 22 Dec 2026 | Claude Code | Wrote the first version of the scoring rules, simulator, API, WebSocket hub, web screens, tests and docs | Automated tests, type check, and a browser check of the live feed, reconnect and login |
| 26 Dec 2026 | Claude Code | Wrote predictions, chat, moderation, commentary, "Ask the match", offline mode and the load test | Automated tests, a 50-fan load test, a browser check of every screen, and a feature check on the live link |
