import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { createApp, type AppOptions } from "../server/app.ts";
import { openDb } from "../server/db.ts";

const admin = { email: "admin@example.test", password: "test-admin-password" };

/** Starts the real app with an in-memory Postgres. Balls are bowled only when a test asks. */
export async function startApp(extra: Partial<AppOptions> = {}) {
  const db = await openDb(undefined, "memory://");
  const options: AppOptions = { db, jwtSecret: "test-secret", adminEmail: admin.email, adminPassword: admin.password, ballIntervalMs: null, ...extra };
  const app = await createApp(options);
  await new Promise<void>((resolve) => app.server.listen(0, resolve));
  const { port } = app.server.address() as AddressInfo;
  const base = `http://localhost:${port}`;

  async function call(method: string, path: string, body?: unknown, token?: string) {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  }
  const adminToken: string = (await call("POST", "/api/auth/login", admin)).body.token;
  let fans = 0;

  return {
    app, db, port, options, call, adminToken,
    simulate: (balls: number, match = "demo") => call("POST", `/api/matches/${match}/simulate`, { balls }, adminToken),
    async fan(name = "Fan"): Promise<string> {
      return (await call("POST", "/api/auth/signup", { email: `fan${++fans}@example.test`, password: "long-enough", name })).body.token;
    },
    connect(query: string) {
      const ws = new WebSocket(`ws://localhost:${port}/ws?${query}`);
      const messages: any[] = [];
      ws.on("message", (raw) => {
        const message = JSON.parse(String(raw));
        messages.push({ ...message, delay: Date.now() - Date.parse(message.at) });
      });
      const opened = new Promise<void>((resolve, reject) => ws.once("open", resolve).once("error", reject));
      return { ws, messages, opened, get balls() { return messages.filter((m) => m.type === "ball"); } };
    },
    async close() {
      await app.close();
      await db.close();
    },
  };
}

export async function until(done: () => boolean | Promise<boolean>) {
  for (const end = Date.now() + 5000; !(await done()); await new Promise((r) => setTimeout(r, 5)))
    if (Date.now() > end) throw new Error("timed out");
}
export const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
