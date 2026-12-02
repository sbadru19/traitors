"use client";
import { useState } from "react";
import { post } from "@/lib/client";

/**
 * A host or TV device that has no session for this game: paste the host link or the TV link to
 * sign in. `game` is the slug in the address bar; `signedInTo` says this device holds another game.
 */
export function HostSignIn({
  title, role, onDone, game, signedInTo,
}: { title: string; role: "host" | "tv"; onDone: (id: string) => void; game?: string; signedInTo?: string }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linkName = role === "tv" ? "TV link" : "host link";
  return (
    <main className="signin">
      <div className="candle" aria-hidden />
      <p className="eyebrow">Traitors</p>
      <h1>{title}</h1>
      {signedInTo ? (
        <p className="muted">
          This device is signed in to another game ({signedInTo}). Paste this game&apos;s {linkName} to switch.
        </p>
      ) : (
        <p className="muted">
          {game ? `Paste the ${linkName} for “${game}”.` : `Paste your ${linkName} to open your game here.`}
          {role === "host" ? " It's the link you saved when you created the game." : " The host has it on their screen, under Links."}
        </p>
      )}
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!key.trim() || busy) return;
          setBusy(true);
          const r = (await post("/api/host/login", { key })) as { ok: boolean; error?: string; id?: string; role?: string };
          setBusy(false);
          if (!r.ok) return setError(r.error ?? "That didn't work.");
          if (game && r.id !== game) return setError(`That link opens a different game (${r.id}).`);
          if (role === "host" && r.role !== "host") return setError("That's a TV link. The host screen needs the host link.");
          onDone(r.id ?? "");
        }}
      >
        <div>
          <label className="lbl" htmlFor="host-key">
            {role === "tv" ? "TV link" : "Host link"}
          </label>
          <input
            id="host-key"
            name="key"
            className="field"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={role === "tv" ? "https://…/t/…" : "https://…/h/…"}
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
        <button className="btn primary big block" disabled={busy || !key.trim()}>
          {busy ? "Opening…" : "Open"}
        </button>
      </form>
      <p className="muted" style={{ marginTop: 24 }}>
        No game yet? <a href="/new">Create one</a>. New to hosting? <a href="/how-to-host">Read how to host</a>.
      </p>
    </main>
  );
}
