"use client";
import { useState } from "react";
import { post } from "@/lib/client";
import { slugify } from "@/lib/engine";

/**
 * A device that has no host session for this game: type the host PIN to sign in. `game` is the
 * slug in the address bar; without one (the /host door) the form asks for the game's address too.
 * `signedInTo` says this device holds another game's host session.
 */
export function HostSignIn({ title, onDone, game, signedInTo }: { title: string; onDone: (id: string) => void; game?: string; signedInTo?: string }) {
  const [address, setAddress] = useState(game ?? "");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slug = slugify(address);
  return (
    <main className="signin">
      <div className="candle" aria-hidden />
      <p className="eyebrow">Traitors</p>
      <h1>{title}</h1>
      <p className="muted">
        {signedInTo
          ? `This device is signed in to another game (${signedInTo}). Enter this game's host PIN to switch.`
          : "Enter the host PIN. It was shown when the game was created, and it's under Links on any host screen that's signed in."}
      </p>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!slug || !pin.trim() || busy) return;
          setBusy(true);
          const r = (await post("/api/host/login", { game: slug, pin })) as { ok: boolean; error?: string; id?: string };
          setBusy(false);
          if (!r.ok) return setError(r.error ?? "That didn't work.");
          onDone(r.id ?? slug);
        }}
      >
        {!game && (
          <div>
            <label className="lbl" htmlFor="host-game">
              Game address
            </label>
            <div className="row">
              <span className="muted">traitors.mithani.site/</span>
              <input
                id="host-game"
                name="game"
                className="field grow"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="maya"
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value);
                  setError(null);
                }}
                autoFocus
              />
            </div>
          </div>
        )}
        <div>
          <label className="lbl" htmlFor="host-pin">
            Host PIN
          </label>
          <input
            id="host-pin"
            name="pin"
            className="field"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="483 920"
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
              setError(null);
            }}
            autoFocus={!!game}
          />
        </div>
        {error && (
          <p className="t-traitor" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary big block" disabled={busy || !slug || pin.replace(/\D/g, "").length < 6}>
          {busy ? "Opening…" : "Open the host screen"}
        </button>
      </form>
      <p className="muted" style={{ marginTop: 24 }}>
        No game yet? <a href="/new">Create one</a>. New to hosting? <a href="/how-to-host">Read how to host</a>.
      </p>
    </main>
  );
}
