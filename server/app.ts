import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler, type Response } from "express";
import { z } from "zod";
import { currentInnings, OVERS_PER_INNINGS, type ChatMessage } from "../shared/cricket.ts";
import { BUCKETS, isOpen } from "../shared/predictions.ts";
import { askTheMatch } from "./ask.ts";
import { checkPassword, createToken, ensureAdmin, FailureLimiter, hashPassword, RateLimiter, requireAdmin, requireUser, type User } from "./auth.ts";
import { Commentator, plainLine } from "./commentary.ts";
import { isDuplicate, type Db } from "./db.ts";
import { attachHub } from "./hub.ts";
import type { Llm } from "./llm.ts";
import { Match } from "./match.ts";
import { isAllowed } from "./moderation.ts";
import { leaderboard, myPredictions, savePrediction, scorePredictions } from "./predictions.ts";
import { MATCHES } from "./teams.ts";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email"));
const signupBody = z.object({
  email,
  password: z.string().min(8, "Use at least 8 characters for the password").max(200),
  name: z.string().trim().min(1, "Enter your name").max(40, "Use at most 40 characters for the name"),
});
const loginBody = z.object({ email, password: z.string().min(1, "Enter your password").max(200) });
const simulateBody = z.object({ balls: z.number().int().min(1).max(60).default(1) });
const predictionBody = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(OVERS_PER_INNINGS),
  bucket: z.enum(BUCKETS, "Choose 0-5, 6-10 or 11+"),
});
const chatBody = z.object({ text: z.string().trim().min(1, "Write a message").max(300, "Use at most 300 characters") });
const askBody = z.object({ question: z.string().trim().min(1, "Ask a question").max(300, "Use at most 300 characters") });
const sinceQuery = z.coerce.number().int().min(0).default(0);

const publicUser = ({ id, email, name, role }: User): User => ({ id, email, name, role });

export type AppOptions = {
  db: Db;
  jwtSecret: string;
  adminEmail?: string;
  adminPassword?: string;
  ballIntervalMs: number | null; // null: only bowl when asked (used by tests)
  idleAfterMs?: number; // pause the demo when nobody has used it for this long; 0 never pauses
  llm?: Llm | null; // answers questions and moderates chat
  commentaryLlm?: Llm | null;
  commentaryGapMs?: number;
};

export async function createApp({
  db, jwtSecret, adminEmail, adminPassword, ballIntervalMs,
  idleAfterMs = 0, llm = null, commentaryLlm = null, commentaryGapMs = 0,
}: AppOptions) {
  await ensureAdmin(db, adminEmail, adminPassword);
  const matches = new Map(MATCHES.map((m) => [m.id, new Match(m.id, m.title, m.teams, db)]));
  await Promise.all([...matches.values()].map((match) => match.load()));
  for (const match of matches.values()) {
    // A restart can cut off commentary and scoring that were about to happen.
    const missing = match.log.filter((entry) => !entry.ball.commentary);
    if (missing.length) await match.addCommentary(missing.map(({ ball }) => ({ seq: ball.seq, text: plainLine(ball), source: "plain" })));
    await scorePredictions(db, match);
  }

  const app = express();
  app.set("trust proxy", 1); // the host's proxy tells us the fan's real IP
  app.disable("x-powered-by");
  app.use(express.json({ limit: "10kb" }));
  const user = requireUser(db, jwtSecret);

  app.get("/api/health", (_req, res) => void res.json({ status: "ok" }));

  app.post("/api/auth/signup", async (req, res) => {
    const body = signupBody.parse(req.body);
    try {
      const { rows } = await db.query<User>(
        "INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name, role",
        [body.email, body.name, await hashPassword(body.password)]);
      res.status(201).json({ token: createToken(rows[0]!, jwtSecret), user: rows[0] });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      res.status(409).json({ error: "This email already has an account. Log in instead." });
    }
  });

  const limiter = new FailureLimiter(10, 15 * 60_000);
  const nobody = await hashPassword("no such user");
  app.post("/api/auth/login", async (req, res) => {
    const body = loginBody.parse(req.body);
    const key = `${req.ip} ${body.email}`;
    if (limiter.isBlocked(key)) return void res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
    const { rows } = await db.query<User & { password_hash: string }>("SELECT * FROM users WHERE email = $1", [body.email]);
    // Check a password even when the email is unknown, so the timing does not reveal who has an account.
    const correct = await checkPassword(body.password, rows[0]?.password_hash ?? nobody);
    if (!rows[0] || !correct) {
      limiter.fail(key);
      return void res.status(401).json({ error: "Wrong email or password" });
    }
    limiter.clear(key);
    res.json({ token: createToken(rows[0], jwtSecret), user: publicUser(rows[0]) });
  });

  app.get("/api/auth/me", user, (_req, res) => void res.json({ user: res.locals.user }));

  const summary = (match: Match) => ({ id: match.id, title: match.title, seq: match.state.seq, status: match.state.seq === 0 ? "upcoming" : "live" });
  const findMatch = (id: unknown, res: Response) => {
    const match = matches.get(String(id));
    if (!match) res.status(404).json({ error: "Match not found" });
    return match;
  };

  let lastUsed = Date.now();
  app.use("/api/matches", (_req, _res, next) => {
    lastUsed = Date.now();
    next();
  });

  app.get("/api/matches", (_req, res) => void res.json({ matches: [...matches.values()].map(summary) }));

  // Everything a fan needs on opening the page. `state.seq` is where their live feed starts.
  app.get("/api/matches/:id", (req, res) => {
    const match = findMatch(req.params.id, res);
    if (match) res.json({ match: summary(match), state: match.state, recent: match.log.slice(-60).map((entry) => entry.ball) });
  });

  app.get("/api/matches/:id/balls", (req, res) => {
    const match = findMatch(req.params.id, res);
    if (match) res.json({ balls: match.since(sinceQuery.parse(req.query.since)).map((entry) => entry.ball) });
  });

  app.post("/api/matches/:id/simulate", user, requireAdmin, async (req, res) => {
    const match = findMatch(req.params.id, res);
    if (!match) return;
    const { balls: count } = simulateBody.parse(req.body ?? {});
    const balls = [];
    for (let i = 0; i < count; i++) balls.push(await match.bowl());
    res.json({ balls });
  });

  app.post("/api/matches/:id/predictions", user, async (req, res) => {
    const match = findMatch(req.params.id, res);
    if (!match) return;
    const body = predictionBody.parse(req.body);
    // Checked on the server's own copy of the match, so a slow or changed phone clock does not matter.
    if (!isOpen(match.state, match.log.at(-1)?.ball, body.innings, body.over))
      return void res.status(409).json({ error: "Predictions for this over are locked" });
    try {
      res.status(201).json({ prediction: await savePrediction(db, match, (res.locals.user as User).id, body) });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      res.status(409).json({ error: "You already predicted this over" });
    }
  });

  app.get("/api/matches/:id/predictions", user, async (req, res) => {
    const match = findMatch(req.params.id, res);
    if (match) res.json({ predictions: await myPredictions(db, match.id, (res.locals.user as User).id) });
  });

  app.get("/api/matches/:id/leaderboard", async (req, res) => {
    const match = findMatch(req.params.id, res);
    if (match) res.json({ leaderboard: await leaderboard(db, match.id) });
  });

  app.get("/api/matches/:id/chat", async (req, res) => {
    const match = findMatch(req.params.id, res);
    if (!match) return;
    const { rows } = await db.query<ChatMessage>(
      `SELECT 'chat' AS type, c.id, c.match_id AS "matchId", c.user_id AS "userId", u.name, c.text, c.created_at AS at
       FROM chat c JOIN users u ON u.id = c.user_id WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT 50`, [match.id]);
    res.json({ messages: rows.reverse() });
  });

  const chatLimit = new RateLimiter(5, 10_000);
  app.post("/api/matches/:id/chat", user, async (req, res) => {
    const match = findMatch(req.params.id, res);
    if (!match) return;
    const { text } = chatBody.parse(req.body);
    const { id: userId, name } = res.locals.user as User;
    // Counted before moderation, so nobody can use up our AI limit with a flood of messages.
    if (!chatLimit.allow(userId)) return void res.status(429).json({ error: "Slow down: 5 messages every 10 seconds" });
    if (!(await isAllowed(text, llm))) return void res.status(422).json({ error: "That message breaks the chat rules, so it wasn't sent" });
    const { rows } = await db.query<{ id: number; at: string }>(
      "INSERT INTO chat (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, created_at AS at", [match.id, userId, text]);
    const message: ChatMessage = { type: "chat", ...rows[0]!, matchId: match.id, userId, name, text };
    hub.broadcast(match.id, { ...message });
    res.status(201).json({ message });
  });

  const askLimit = new RateLimiter(10, 60_000);
  app.post("/api/matches/:id/ask", async (req, res) => {
    const match = findMatch(req.params.id, res);
    if (!match) return;
    const { question } = askBody.parse(req.body);
    if (!askLimit.allow(req.ip ?? "")) return void res.status(429).json({ error: "Too many questions. Wait a minute and try again." });
    res.json(await askTheMatch(match, question, llm));
  });

  app.use("/api", (_req, res) => void res.status(404).json({ error: "Not found" }));

  const dist = fileURLToPath(new URL("../web/dist", import.meta.url));
  if (existsSync(dist)) app.use(express.static(dist));

  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof z.ZodError) return void res.status(400).json({ error: error.issues[0]?.message ?? "Invalid request" });
    if (error?.status >= 400 && error.status < 500) return void res.status(error.status).json({ error: "Invalid request" });
    console.error(error);
    res.status(500).json({ error: "Something went wrong. Try again." });
  };
  app.use(onError);

  const server = createServer(app);
  const hub = attachHub(server, matches);

  const commentators = [...matches.values()].map((match) => {
    let scoring = Promise.resolve();
    match.listeners.push(({ ball }) => {
      const overEnded = (ball.legal && ball.ball === 6) || !!match.state.result || currentInnings(match.state).number !== ball.innings;
      if (!overEnded) return;
      scoring = scoring.then(async () => {
        if (await scorePredictions(db, match)) hub.broadcast(match.id, { type: "leaderboard", leaderboard: await leaderboard(db, match.id) });
      }).catch((error) => console.error("scoring failed, will retry after the next over:", error));
    });
    const commentator = new Commentator(match, commentaryLlm, commentaryGapMs, () => hub.fans(match.id) > 0,
      (lines) => hub.broadcast(match.id, { type: "commentary", lines }));
    return { stop: async () => { await commentator.stop(); await scoring; } };
  });

  // With nobody watching, the demo waits. This keeps a free database and AI plan inside their monthly limits.
  const isPaused = (id: string) => () => idleAfterMs > 0 && hub.fans(id) === 0 && Date.now() - lastUsed > idleAfterMs;
  if (ballIntervalMs) for (const m of MATCHES) if (m.autoplay) matches.get(m.id)!.start(ballIntervalMs, isPaused(m.id));

  return {
    server,
    matches,
    async close() {
      await Promise.all([...matches.values()].map((match) => match.stop()));
      await Promise.all(commentators.map((c) => c.stop()));
      hub.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
