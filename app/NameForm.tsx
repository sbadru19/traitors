"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { post } from "@/lib/client";
import { SIGNUP_NAME_MAX } from "@/lib/content";
import s from "./landing.module.css";

/** The door of a game guests sign themselves into: one name field, one button. */
export function NameForm({ game }: { game: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (busy) return;
    if (!name.trim()) {
      setError("Type your first name.");
      return;
    }
    setBusy(true);
    const r = await post("/api/register", { game, name });
    if (r.ok) {
      router.replace("/play");
      return;
    }
    setBusy(false);
    setError(r.error ?? "That didn't work. Try again.");
  }

  return (
    <form
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="lbl" htmlFor="guest-name">
        Your first name
      </label>
      <input
        id="guest-name"
        name="name"
        className={`field ${s.nameField} ${error ? s.boxBad : ""}`}
        value={name}
        maxLength={SIGNUP_NAME_MAX}
        autoFocus
        autoComplete="given-name"
        autoCapitalize="words"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        placeholder="First name"
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
      />
      <p className={s.error} role="alert" aria-live="polite">
        {error ?? ""}
      </p>
      <button className="btn primary big block" disabled={busy || !name.trim()}>
        {busy ? "Taking your seat…" : "Take your seat"}
      </button>
    </form>
  );
}
