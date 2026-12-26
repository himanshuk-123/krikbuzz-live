import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatMessage } from "../../shared/cricket.ts";
import { api, type User } from "./api.ts";

export function Chat({ messages, user, onLogin }: { messages: ChatMessage[] | null; user: User | null; onLogin: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api("/matches/demo/chat", { text }); // it appears when the server sends it to everyone
      setText("");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card chat" aria-label="Fan chat">
      <ol ref={list} role="log" aria-label="Messages" tabIndex={0}>
        {!messages && <li className="hint">Loading…</li>}
        {messages?.length === 0 && <li className="hint">No messages yet. Say hello.</li>}
        {messages?.map((m) => <li key={m.id} className={m.userId === user?.id ? "mine" : undefined}><b>{m.name}</b> {m.text}</li>)}
      </ol>
      <p className="form-error" role="alert">{error}</p>
      {user ? (
        <form className="send" onSubmit={send}>
          <input aria-label="Your message" placeholder="Your message" value={text} maxLength={300} autoComplete="off" onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={busy}>{busy ? "Sending…" : "Send"}</button>
        </form>
      ) : (
        <button className="primary" onClick={onLogin}>Log in to chat</button>
      )}
    </section>
  );
}
