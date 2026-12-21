"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { post } from "@/lib/client";
import s from "./admin.module.css";

/** A time in the viewer's own time zone. Formatted after load, so the server's zone never shows. "Unknown" for a time no date can hold. */
export function When({ ms }: { ms: number }) {
  const [text, setText] = useState("");
  const d = new Date(ms);
  const valid = !Number.isNaN(d.getTime());
  useEffect(() => {
    if (!valid) return;
    const d = new Date(ms);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    setText(
      d.toLocaleString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" }),
    );
  }, [ms, valid]);
  if (!valid) return <span className="muted">Unknown</span>;
  return (
    <time dateTime={d.toISOString()} className={s.when}>
      {text}
    </time>
  );
}

/** One box for the admin key. */
export function AdminSignIn() {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <main className="signin">
      <p className="eyebrow">Traitors</p>
      <h1>Game log</h1>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!key || busy) return;
          setBusy(true);
          const r = await post("/api/admin/login", { key });
          setBusy(false);
          if (!r.ok) {
            setKey("");
            return setError(r.error ?? "That didn't work.");
          }
          router.refresh();
        }}
      >
        <div>
          <label className="lbl" htmlFor="admin-key">
            Admin key
          </label>
          <input
            id="admin-key"
            name="key"
            className="field"
            type="password"
            autoComplete="current-password"
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setError(null);
            }}
            autoFocus
          />
        </div>
        {error && (
          <p className="t-traitor" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary big block" disabled={busy || !key}>
          {busy ? "Opening…" : "Open the log"}
        </button>
      </form>
    </main>
  );
}

/** The catch-up button and sign-out. */
export function AdminTools() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className={s.tools}>
      <button
        type="button"
        className="btn small"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = (await post("/api/admin/catch-up", {})) as { ok: boolean; error?: string; added?: number };
          setBusy(false);
          if (!r.ok) return setNote(r.error ?? "That didn't work.");
          setNote(r.added ? `Added ${r.added} ${r.added === 1 ? "game" : "games"}.` : "Nothing new to add.");
          router.refresh();
        }}
      >
        {busy ? "Adding…" : "Add games that are already running"}
      </button>
      <button
        type="button"
        className="btn small ghost"
        onClick={async () => {
          await post("/api/admin/logout", {});
          router.refresh();
        }}
      >
        Sign out
      </button>
      {note && (
        <p className={`muted ${s.note}`} role="status">
          {note}
        </p>
      )}
    </div>
  );
}
