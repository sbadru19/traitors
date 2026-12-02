"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { post } from "@/lib/client";
import s from "./landing.module.css";

const LEN = 5;
const ALLOWED = /[^A-Z0-9]/g;
const clean = (v: string) => v.toUpperCase().replace(ALLOWED, "");

/** The five code boxes. Shared by the front door and every game's own join page. */
export function JoinForm({ cta = "Enter the castle" }: { cta?: string }) {
  const router = useRouter();
  const [chars, setChars] = useState<string[]>(Array(LEN).fill(""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const bad = q.get("bad");
    const out = q.get("out");
    if (out) setError("You've been signed out of this game.");
    else if (bad === "slow") setError("Too many tries. Wait a minute and try again.");
    else if (bad) setError("That link's code didn't work. Type it in below, or ask the host for a fresh one.");
    if (bad || out) window.history.replaceState(null, "", window.location.pathname);
    fetch("/api/me?v=-1", { cache: "no-store" })
      .then((r) => setSignedIn(r.ok))
      .catch(() => {});
    boxes.current[0]?.focus();
  }, []);

  const code = chars.join("");

  /** Spread typed or pasted text across the boxes starting at `from`. */
  function fill(from: number, text: string) {
    const t = clean(text);
    if (!t) return;
    const next = chars.slice();
    let i = from;
    for (const c of t) {
      if (i >= LEN) break;
      next[i++] = c;
    }
    setChars(next);
    setError(null);
    boxes.current[Math.min(i, LEN - 1)]?.focus();
    if (next.every(Boolean) && i >= LEN) void submit(next.join(""));
  }

  function onKeyDown(i: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace") {
      e.preventDefault();
      const next = chars.slice();
      if (next[i]) next[i] = "";
      else if (i > 0) {
        next[i - 1] = "";
        boxes.current[i - 1]?.focus();
      }
      setChars(next);
    } else if (e.key === "ArrowLeft" && i > 0) boxes.current[i - 1]?.focus();
    else if (e.key === "ArrowRight" && i < LEN - 1) boxes.current[i + 1]?.focus();
  }

  async function submit(c = code) {
    if (busy) return;
    if (c.length < LEN) {
      setError(`Your code has ${LEN} characters.`);
      return;
    }
    setBusy(true);
    const r = await post("/api/join", { code: c });
    if (r.ok) {
      router.replace("/play");
      return;
    }
    setBusy(false);
    setError(r.error ?? "That didn't work. Try again.");
  }

  return (
    <>
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className={s.boxes} role="group" aria-label="Your five-character code">
          {chars.map((c, i) => (
            <input
              key={i}
              ref={(el) => {
                boxes.current[i] = el;
              }}
              className={`${s.box} ${error ? s.boxBad : ""}`}
              value={c}
              inputMode="text"
              autoCapitalize="characters"
              autoCorrect="off"
              autoComplete={i === 0 ? "one-time-code" : "off"}
              spellCheck={false}
              aria-label={`Character ${i + 1} of ${LEN}`}
              onChange={(e) => {
                // Typing replaces the box; autofill or a fast typist can land several characters at once.
                const v = clean(e.target.value);
                if (!v) return;
                if (v.length >= LEN) fill(0, v);
                else fill(i, v.length > 1 && c ? v.replace(c, "") || v : v);
              }}
              onPaste={(e) => {
                e.preventDefault();
                fill(clean(e.clipboardData.getData("text")).length >= LEN ? 0 : i, e.clipboardData.getData("text"));
              }}
              onKeyDown={(e) => onKeyDown(i, e)}
              onFocus={(e) => e.target.select()}
            />
          ))}
        </div>
        <p className={s.error} role="alert" aria-live="polite">
          {error ?? ""}
        </p>
        <button className="btn primary big block" disabled={busy || code.length < LEN}>
          {busy ? "Checking…" : cta}
        </button>
      </form>
      {signedIn && (
        <a className={`btn ghost small ${s.back}`} href="/play">
          You&apos;re already signed in. Back to your game
        </a>
      )}
    </>
  );
}
