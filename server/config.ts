import { randomBytes } from "node:crypto";
import { createLlm } from "./llm.ts";

const production = process.env.NODE_ENV === "production";

function required(name: string): string | undefined {
  const value = process.env[name] || undefined;
  if (!value && production) throw new Error(`${name} must be set in production`);
  return value;
}

const list = (value = "") => value.split(",").map((item) => item.trim()).filter(Boolean);

function llmFor(models: string[]) {
  const { LLM_BASE_URL: url, LLM_API_KEY: key } = process.env;
  return url && key && models.length ? createLlm(url, key, models) : null;
}
const models = list(process.env.LLM_MODELS);
const commentaryModels = list(process.env.LLM_COMMENTARY_MODELS);

export const config = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: required("DATABASE_URL"),
  // On your own computer a random secret is fine; it only means a restart logs you out.
  jwtSecret: required("JWT_SECRET") ?? randomBytes(32).toString("hex"),
  adminEmail: process.env.ADMIN_EMAIL,
  adminPassword: process.env.ADMIN_PASSWORD,
  ballIntervalMs: Number(process.env.BALL_INTERVAL_MS || 2800),
  idleAfterMs: Number(process.env.IDLE_AFTER_MS || 600_000),
  llm: llmFor(models),
  commentaryLlm: llmFor(commentaryModels.length ? commentaryModels : models),
  commentaryGapMs: Number(process.env.COMMENTARY_GAP_MS || 15_000),
};
