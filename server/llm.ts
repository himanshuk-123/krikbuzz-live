export type LlmRequest = { system: string; user: string; timeoutMs: number };
/** Sends a prompt and returns the parsed JSON reply. Throws when no model can answer. */
export type Llm = (request: LlmRequest) => Promise<unknown>;

/**
 * Works with any provider that has an OpenAI-style API (Groq, Gemini, OpenRouter).
 * Models are tried in order. One that hits its limit is left alone for a while.
 */
export function createLlm(baseUrl: string, apiKey: string, models: string[]): Llm {
  const restingUntil = new Map<string, number>();

  return async ({ system, user, timeoutMs }) => {
    const signal = AbortSignal.timeout(timeoutMs); // one time limit for all attempts together
    let problem = "every model is resting";
    for (const model of models) {
      if ((restingUntil.get(model) ?? 0) > Date.now()) continue;
      const res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          response_format: { type: "json_object" },
          ...(model.includes("gpt-oss") && { reasoning_effort: "low" }),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        return JSON.parse(data.choices?.[0]?.message?.content ?? "");
      }
      problem = `${model} answered ${res.status}`;
      const seconds = Number(res.headers.get("retry-after")) || 60;
      restingUntil.set(model, Date.now() + Math.min(seconds, 3600) * 1000);
      console.warn(`AI: ${problem}`);
    }
    throw new Error(`AI unavailable: ${problem}`);
  };
}
