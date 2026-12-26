import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, setToken, type User } from "./api.ts";

export function AuthDialog({ onClose, onUser }: { onClose: () => void; onUser: (user: User) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  useEffect(() => dialog.current?.showModal(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const { token, user } = await api<{ token: string; user: User }>(`/auth/${mode}`, fields);
      setToken(token);
      onUser(user);
      dialog.current?.close();
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="auth" aria-labelledby="auth-title" onClose={onClose}>
      <form onSubmit={submit}>
        <h2 id="auth-title">{signup ? "Create your account" : "Log in"}</h2>
        {signup && (
          <label>Name<input name="name" autoComplete="name" required maxLength={40} /></label>
        )}
        <label>Email<input name="email" type="email" autoComplete="email" required /></label>
        <label>
          Password
          <input name="password" type="password" required minLength={signup ? 8 : undefined}
            autoComplete={signup ? "new-password" : "current-password"} />
          {signup && <small>At least 8 characters</small>}
        </label>
        <p className="form-error" role="alert">{error}</p>
        <button className="primary" disabled={busy}>{busy ? "Please wait…" : signup ? "Create account" : "Log in"}</button>
        <button type="button" className="link" onClick={() => { setMode(signup ? "login" : "signup"); setError(""); }}>
          {signup ? "I already have an account" : "Create an account"}
        </button>
        <button type="button" className="link" onClick={() => dialog.current?.close()}>Cancel</button>
      </form>
    </dialog>
  );
}
