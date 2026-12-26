import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { createLlm } from "../server/llm.ts";

it("moves to the next model at a limit, rests the first, and gives up on time", async () => {
  const asked: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const { model } = JSON.parse(body);
    asked.push(`${req.url} ${req.headers.authorization} ${model}`);
    if (model === "busy") return void res.writeHead(429, { "retry-after": "30" }).end();
    if (model === "slow") return;
    res.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const url = `http://localhost:${(server.address() as AddressInfo).port}/v1/`;
  const request = { system: "s", user: "u", timeoutMs: 2000 };
  const llm = createLlm(url, "key", ["busy", "good"]);
  expect(await llm(request)).toEqual({ ok: true });
  expect(await llm(request)).toEqual({ ok: true });
  expect(asked).toEqual(["busy", "good", "good"].map((model) => `/v1/chat/completions Bearer key ${model}`));
  await expect(createLlm(url, "key", ["slow"])({ ...request, timeoutMs: 100 })).rejects.toThrow();
  server.closeAllConnections();
  server.close();
});
