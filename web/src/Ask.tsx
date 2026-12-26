import { useState, type FormEvent } from "react";
import { api } from "./api.ts";

const EXAMPLES = ["Who is the top scorer?", "Who has the best bowling?", "How many sixes so far?"];

export function Ask() {
  const [question, setQuestion] = useState("");
  const [log, setLog] = useState<{ question: string; answer: string }[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function ask(text: string) {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const { answer } = await api<{ answer: string }>("/matches/demo/ask", { question: text });
      setLog((list) => [{ question: text, answer }, ...list].slice(0, 10));
      setQuestion("");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card ask" aria-label="Ask the match">
      <h3>Ask about this match</h3>
      <form className="send" onSubmit={(event: FormEvent) => { event.preventDefault(); void ask(question); }}>
        <input aria-label="Your question" placeholder="Your question" value={question} maxLength={300} autoComplete="off" onChange={(e) => setQuestion(e.target.value)} />
        <button className="primary" disabled={busy}>{busy ? "Checking…" : "Ask"}</button>
      </form>
      <p className="form-error" role="alert">{error}</p>
      <div className="examples">{EXAMPLES.map((text) => <button key={text} disabled={busy} onClick={() => ask(text)}>{text}</button>)}</div>
      <dl aria-live="polite">{log.map((item, i) => <div key={log.length - i}><dt>{item.question}</dt><dd>{item.answer}</dd></div>)}</dl>
      <p className="hint">Every number comes from the stored match, not from the AI.</p>
    </section>
  );
}
