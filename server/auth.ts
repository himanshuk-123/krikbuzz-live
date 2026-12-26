import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import type { Db } from "./db.ts";

export type User = { id: string; email: string; name: string; role: "fan" | "admin" };

const derive = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${(await derive(password, salt, 64)).toString("hex")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":") as [string, string];
  return timingSafeEqual(await derive(password, salt, 64), Buffer.from(hash, "hex"));
}

export const createToken = (user: User, secret: string) => jwt.sign({}, secret, { subject: user.id, expiresIn: "7d" });

/** Requires a valid token. The role is read from the database, never from the token. */
export function requireUser(db: Db, secret: string): RequestHandler {
  return async (req, res, next) => {
    let id: string | undefined;
    try {
      const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1] ?? "";
      id = (jwt.verify(token, secret, { algorithms: ["HS256"] }) as jwt.JwtPayload).sub;
    } catch {
      /* handled below */
    }
    const user = id && (await db.query<User>("SELECT id, email, name, role FROM users WHERE id = $1", [id])).rows[0];
    if (!user) return void res.status(401).json({ error: "Please log in" });
    res.locals.user = user;
    next();
  };
}

export const requireAdmin: RequestHandler = (_req, res, next) => {
  if ((res.locals.user as User).role !== "admin") return void res.status(403).json({ error: "Admins only" });
  next();
};

/** Creates the admin from the environment. Signup can only ever create fans. */
export async function ensureAdmin(db: Db, email?: string, password?: string) {
  if (!email || !password) return;
  await db.query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin'`,
    [email.trim().toLowerCase(), await hashPassword(password)],
  );
}

/** Allows a number of wrong passwords per key, then blocks until the window ends. */
export class FailureLimiter {
  private failures = new Map<string, { count: number; until: number }>();
  constructor(private max: number, private windowMs: number) {}
  isBlocked(key: string) {
    const entry = this.failures.get(key);
    return !!entry && entry.until > Date.now() && entry.count >= this.max;
  }
  fail(key: string) {
    const now = Date.now();
    if (this.failures.size > 10_000) for (const [k, v] of this.failures) if (v.until <= now) this.failures.delete(k);
    const entry = this.failures.get(key);
    if (entry && entry.until > now) entry.count++;
    else this.failures.set(key, { count: 1, until: now + this.windowMs });
  }
  clear(key: string) {
    this.failures.delete(key);
  }
}

/** Allows `max` actions per key in any window of `windowMs`. */
export class RateLimiter {
  private times = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number) {}
  allow(key: string): boolean {
    const now = Date.now();
    if (this.times.size > 10_000) for (const [k, list] of this.times) if (list.at(-1)! <= now - this.windowMs) this.times.delete(k);
    const recent = (this.times.get(key) ?? []).filter((time) => time > now - this.windowMs);
    if (recent.length >= this.max) return false;
    this.times.set(key, [...recent, now]);
    return true;
  }
}
