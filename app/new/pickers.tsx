"use client";
import { ALL_MISSIONS, SIDE_MISSION_DEFS, suggestTraitors, TUNE_PLAYLIST_URL } from "@/lib/content";
import { TRIVIA_CATEGORIES } from "@/lib/trivia-bank";
import type { Settings } from "@/lib/types";
import s from "./pickers.module.css";

/**
 * The setup choices, shared by the wizard at /new and the host's Setup panel before the deal.
 * Each picker is controlled: it shows `value` and calls `onChange` with the whole new value.
 */

export type NumSetting = "traitors" | "murders" | "banishments" | "rounds" | "endgameAt" | "discussion";
export const SETTING_LABELS: { key: NumSetting; label: string; min: number; max: number; hint: string }[] = [
  { key: "traitors", label: "Traitors", min: 1, max: 8, hint: "About one in five players. Fewer than half." },
  { key: "murders", label: "Murders a night", min: 1, max: 3, hint: "Two keeps a big room moving." },
  { key: "banishments", label: "Banished at each Round Table", min: 1, max: 3, hint: "One vote fills every seat." },
  { key: "rounds", label: "Rounds before the Fire of Truth", min: 2, max: 6, hint: "Three rounds is about three hours." },
  { key: "endgameAt", label: "Fire of Truth once this many are left", min: 3, max: 15, hint: "Whichever comes first." },
  { key: "discussion", label: "Round Table discussion (minutes)", min: 1, max: 30, hint: "" },
];


/** How guests get in: they sign themselves up at the door, or the host lists them and hands out codes. */
export function JoinModePicker({ value, onChange }: { value: boolean; onChange: (selfJoin: boolean) => void }) {
  const modes = [
    { self: true, name: "Guests sign themselves in", how: "The TV shows a QR code. Anyone who wants to play scans it and types their name. You close sign-ups when the room is ready.", needs: "Best when you don't know who's playing until the night." },
    { self: false, name: "I'll enter the names", how: "You list the guests now. Each one gets a private code, on the TV, by text, or on a printed card.", needs: "Best when the guest list is set." },
  ];
  return (
    <ul className={s.cards} aria-label="How guests get in">
      {modes.map((m) => (
        <li key={String(m.self)}>
          <label className={`${s.card} ${value === m.self ? s.on : ""}`}>
            <input type="radio" name="join-mode" checked={value === m.self} onChange={() => onChange(m.self)} />
            <span className={s.cardBody}>
              <span className={s.cardHead}>
                <strong>{m.name}</strong>
              </span>
              <span className={s.cardHow}>{m.how}</span>
              <span className={s.cardNeeds}>{m.needs}</span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

export function MissionPicker({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <ul className={s.cards} aria-label="Missions">
      {ALL_MISSIONS.map((m) => {
        const on = value.includes(m.id);
        const n = value.indexOf(m.id) + 1;
        return (
          <li key={m.id}>
            <label className={`${s.card} ${on ? s.on : ""}`}>
              <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(m.id)} />
              <span className={s.cardBody}>
                <span className={s.cardHead}>
                  <strong>{m.name}</strong>
                  {on && <span className={s.order}>{n}</span>}
                </span>
                <span className={s.cardHow}>{m.how}</span>
                <span className={s.cardNeeds}>{m.needs}</span>
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

export function SideMissionPicker({
  rounds, value, onChange, watcher, onWatcher, disabled,
}: { rounds: number; value: string[]; onChange: (v: string[]) => void; watcher: string; onWatcher: (w: string) => void; disabled?: boolean }) {
  // One slot per round from round 2. Round 1 has no breakfast, so nothing opens there.
  const slots = Math.max(0, rounds - 1);
  const list = Array.from({ length: slots }, (_, i) => value[i] ?? "");
  const set = (i: number, id: string) => {
    const next = list.slice();
    next[i] = id;
    while (next.length && next[next.length - 1] === "") next.pop();
    onChange(next);
  };
  const chosen = list.filter(Boolean).map((id) => SIDE_MISSION_DEFS.find((d) => d.id === id)!).filter(Boolean);
  const needsWatcher = chosen.some((d) => d.needsWatcher);
  const preps = chosen.map((d) => d.prep).filter((p): p is string => !!p);
  return (
    <div className={s.stack}>
      <ul className={s.slots}>
        {list.map((id, i) => (
          <li key={i} className={s.slot}>
            <label className="lbl" htmlFor={`side-${i}`}>
              Round {i + 2}
            </label>
            <select id={`side-${i}`} className="field" value={id} disabled={disabled} onChange={(e) => set(i, e.target.value)}>
              <option value="">No secret mission</option>
              {SIDE_MISSION_DEFS.filter((d) => d.id === id || !list.includes(d.id)).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            {id && <p className={s.hint}>{SIDE_MISSION_DEFS.find((d) => d.id === id)?.blurb}</p>}
          </li>
        ))}
      </ul>
      {needsWatcher && (
        <div>
          <label className="lbl" htmlFor="watcher">
            Who watches the room for these?
          </label>
          <input
            id="watcher"
            className="field"
            value={watcher}
            maxLength={30}
            disabled={disabled}
            placeholder="A co-host who isn't playing. Leave empty if that's you."
            onChange={(e) => onWatcher(e.target.value)}
          />
          <p className={s.hint}>The Traitor&apos;s card names this person, so they know who to perform for. Whoever it is can&apos;t be a player.</p>
        </div>
      )}
      {preps.length > 0 && (
        <div className={s.prep}>
          <p className="lbl">Before the game</p>
          <ul>
            {preps.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function TriviaPicker({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className={s.stack}>
      <ul className={s.chips} aria-label="Trivia categories">
        {TRIVIA_CATEGORIES.map((c) => {
          const on = value.includes(c.id);
          return (
            <li key={c.id}>
              <label className={`${s.chip} ${on ? s.on : ""}`} title={c.blurb}>
                <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(c.id)} />
                <span>{c.name}</span>
              </label>
              <span className={s.chipBlurb}>{c.blurb}</span>
            </li>
          );
        })}
      </ul>
      <p className={s.hint}>
        {value.length === 0
          ? "Nothing picked draws from every category."
          : `Ten questions a sprint, spread across your ${value.length === 1 ? "category" : `${value.length} categories`}. Pick what your room would enjoy; each category is written for a mixed-age table.`}
      </p>
    </div>
  );
}

/**
 * The number rules. `commit: "change"` (the wizard) reports every keystroke into local state;
 * `commit: "blur"` (the host panel, where each change is a saved host action) reports once the
 * field is left, and only if the value moved.
 */
export function NumberSettings({
  value, onChange, players, disabled, commit = "change",
}: { value: Settings; onChange: (patch: Partial<Settings>) => void; players?: number; disabled?: boolean; commit?: "change" | "blur" }) {
  return (
    <div className={s.nums}>
      {SETTING_LABELS.map((n) => (
        <label key={n.key} className={s.num}>
          <span className={s.numLabel}>
            {n.label}
            {n.key === "traitors" && players ? <span className={s.hint}> Suggested for {players}: {suggestTraitors(players)}.</span> : n.hint ? <span className={s.hint}> {n.hint}</span> : null}
          </span>
          {commit === "change" ? (
            <input
              className={`field ${s.numField}`}
              type="number"
              inputMode="numeric"
              name={n.key}
              min={n.min}
              max={n.max}
              value={value[n.key]}
              disabled={disabled}
              onChange={(e) => onChange({ [n.key]: Number(e.target.value) })}
            />
          ) : (
            <input
              className={`field ${s.numField}`}
              type="number"
              inputMode="numeric"
              name={n.key}
              min={n.min}
              max={n.max}
              defaultValue={value[n.key]}
              key={`${n.key}-${value[n.key]}`}
              disabled={disabled}
              onBlur={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v !== value[n.key]) onChange({ [n.key]: v });
              }}
            />
          )}
        </label>
      ))}
    </div>
  );
}

export function PlaylistField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <div>
      <label className="lbl" htmlFor="playlist">
        Spotify playlist for Name That Tune
      </label>
      <input
        id="playlist"
        className="field"
        inputMode="url"
        value={value}
        disabled={disabled}
        placeholder="Leave empty for the house playlist"
        onChange={(e) => onChange(e.target.value)}
      />
      <p className={s.hint}>
        The house playlist runs easy to hard, pop and Bollywood, and the host screen cues each song by name.{" "}
        <a href={TUNE_PLAYLIST_URL} target="_blank" rel="noreferrer">
          Open it on Spotify
        </a>
        . With your own playlist the cues read &ldquo;your pick&rdquo;.
      </p>
    </div>
  );
}
