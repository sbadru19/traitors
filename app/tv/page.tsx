"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { slugify } from "@/lib/engine";

/** The TV door: type the game's address and the TV opens. No sign-in: the TV shows only what the room may see. */
export default function TvDoor() {
  const router = useRouter();
  const [address, setAddress] = useState("");
  const slug = slugify(address);
  return (
    <main className="signin">
      <div className="candle" aria-hidden />
      <p className="eyebrow">Traitors</p>
      <h1>The TV</h1>
      <p className="muted">Open this on the laptop plugged into the TV. Type the game&apos;s address, the part after the slash.</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (slug) router.push(`/${slug}/tv`);
        }}
      >
        <div>
          <label className="lbl" htmlFor="tv-game">
            Game address
          </label>
          <div className="row">
            <span className="muted">traitors.mithani.site/</span>
            <input
              id="tv-game"
              name="game"
              className="field grow"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="maya"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              autoFocus
            />
          </div>
        </div>
        <button className="btn primary big block" disabled={!slug}>
          Open the TV
        </button>
      </form>
    </main>
  );
}
