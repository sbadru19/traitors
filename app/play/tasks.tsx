"use client";
import { useEffect, useRef, useState } from "react";
import { listNames, post, useServerNow } from "@/lib/client";
import { TRIVIA_SECONDS } from "@/lib/trivia";
import type { PlayerView } from "@/lib/views";
import { Seal } from "./Seal";
import s from "./play.module.css";

type Task = PlayerView["task"];
type Of<K extends Task["kind"]> = Extract<Task, { kind: K }>;
export interface Ctx {
  view: PlayerView;
  /** Posts a player action; shows a toast on failure; refreshes on success. */
  act: (body: unknown) => Promise<boolean>;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function Stamp({ label = "Locked in" }: { label?: string }) {
  return (
    <span className={s.stamp} role="status">
      {label}
    </span>
  );
}

/* ---------------- wait ---------------- */

export function WaitTask({ task, view }: { task: Of<"wait">; view: PlayerView }) {
  return (
    <section className={s.card}>
      <h2 className={s.h}>{task.title}</h2>
      <p className={s.msg}>{task.msg}</p>
      {view.phase === "lobby" && view.me.code && (
        <p className="muted">
          If this page closes, come back with your code: <strong>{view.me.code}</strong>
        </p>
      )}
      {view.mission && (
        <div className={s.mission}>
          <p className="eyebrow">Mission · {view.mission.name}</p>
          <p>{view.mission.how}</p>
          <p className="muted">{view.mission.reward}</p>
        </div>
      )}
    </section>
  );
}

/* ---------------- role ---------------- */

export function RoleTask({ view, act }: Ctx) {
  const [looked, setLooked] = useState(view.seen);
  const [busy, setBusy] = useState(false);
  return (
    <section className={`${s.card} ${s.center}`}>
      <h2 className={s.h}>Your role is sealed</h2>
      <p className={s.msg}>Shield your screen, then press and hold the seal. Let go and it hides again.</p>
      <Seal view={view} big onRevealed={() => setLooked(true)} markSeen={() => act({ type: "seen" })} />
      {view.seen ? (
        <Stamp label="Seen" />
      ) : (
        // Holding the seal marks it seen on its own; the button stays for a hold that didn't land.
        <button
          className="btn primary big block"
          disabled={!looked || busy}
          onClick={async () => {
            setBusy(true);
            await act({ type: "seen" });
            setBusy(false);
          }}
        >
          I&apos;ve seen it
        </button>
      )}
      {view.seen && <p className="muted">Keep it to yourself. The seal stays here all night.</p>}
    </section>
  );
}

/* ---------------- people grid ---------------- */

function PeopleGrid({
  people,
  chosen,
  onPick,
  disabled,
  label,
  shielded,
}: {
  people: { id: string; name: string }[];
  chosen: string[];
  onPick: (id: string) => void;
  disabled?: boolean;
  label: string;
  /** Traitors at night only: players holding a Shield, marked and not pickable. */
  shielded?: string[] | null;
}) {
  return (
    <div className={s.grid} role="group" aria-label={label}>
      {people.map((p) => {
        const on = chosen.includes(p.id);
        const shield = !!shielded?.includes(p.id);
        return (
          <button
            key={p.id}
            type="button"
            className={`${s.person} ${on ? s.personOn : ""} ${shield ? s.personShield : ""}`}
            aria-pressed={on}
            disabled={disabled || shield}
            onClick={() => onPick(p.id)}
          >
            {p.name}
            {shield && <span className={s.shieldMark}>Shield</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------- hold to confirm (the wax seal confirmation) ---------------- */

const CONFIRM_HOLD_MS = 1200;
const HOLD_R = 26;
const HOLD_C = 2 * Math.PI * HOLD_R;

/**
 * Press and hold for CONFIRM_HOLD_MS to run `onConfirm`; letting go early does nothing. Space or
 * Enter held down works the same. An activation with no pointer behind it (click.detail 0, which is
 * how assistive tech fires a button) confirms at once, so a screen-reader user isn't locked out.
 */
function HoldToConfirm({ disabled, onConfirm, children }: { disabled?: boolean; onConfirm: () => void; children: React.ReactNode }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirm = useRef(onConfirm);
  confirm.current = onConfirm;

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const start = () => {
    if (disabled || timer.current) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      confirm.current();
    }, CONFIRM_HOLD_MS);
  };
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled]);

  return (
    <button
      type="button"
      className={`${s.hold} ${holding ? s.holdOn : ""}`}
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic or already-released pointers can't be captured; the hold still works.
        }
        start();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          if (!e.repeat) start();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") stop();
      }}
      onClick={(e) => {
        if (e.detail === 0 && !disabled) confirm.current();
      }}
      onBlur={stop}
    >
      <span className={s.holdSeal} aria-hidden>
        <svg viewBox="0 0 56 56" className={s.ring}>
          <circle cx="28" cy="28" r={HOLD_R} className={s.ringTrack} />
          <circle cx="28" cy="28" r={HOLD_R} className={s.ringFill} style={{ strokeDasharray: HOLD_C, strokeDashoffset: holding ? 0 : HOLD_C }} />
        </svg>
        <span className={s.holdWax} />
      </span>
      <span className={s.holdText}>
        <span className={s.holdLabel}>{children}</span>
        <span className={s.holdHint}>{holding ? "Keep holding" : "Press and hold"}</span>
      </span>
    </button>
  );
}

/* ---------------- night ---------------- */

export function NightTask({ task, act }: { task: Of<"night"> } & Ctx) {
  const saved = task.mine?.picks ?? [];
  const savedMode = task.mine?.mode ?? null;
  const [mode, setMode] = useState<"murder" | "recruit" | "suspect">(
    task.traitor ? (savedMode === "recruit" && task.canRecruit ? "recruit" : "murder") : "suspect",
  );
  const [draft, setDraft] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const need = mode === "murder" ? task.need : 1;
  const picks = draft ?? (savedMode === mode ? saved : []);
  const locked = !!task.mine && savedMode === mode && same(picks, saved);

  function pick(id: string) {
    const cur = picks;
    let next: string[];
    if (need === 1) next = [id];
    else if (cur.includes(id)) next = cur.filter((x) => x !== id);
    else next = cur.length >= need ? [...cur.slice(1), id] : [...cur, id];
    setDraft(next);
  }
  async function lock() {
    setBusy(true);
    const ok = await act({ type: "night", mode, picks });
    setBusy(false);
    if (ok) setDraft(null);
  }

  return (
    <section className={s.card}>
      <h2 className={s.h}>
        {!task.traitor
          ? "Who do you suspect?"
          : mode === "recruit"
            ? "Choose who to recruit."
            : task.need === 0
              ? "Every Faithful left holds a Shield."
              : task.need === 1
              ? "Choose your victim."
              : `Choose ${task.need} victims.`}
      </h2>
      <p className={s.msg}>
        {task.traitor
          ? "Your fellow Traitors see your picks. You can change them until the host seals the night."
          : "Pick one. Nobody sees it tonight; it counts toward the end-of-game reveal."}
      </p>

      {task.traitor && task.canRecruit && (
        <div className={s.toggle} role="radiogroup" aria-label="Tonight's plan">
          {(["murder", "recruit"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              className={`${s.toggleBtn} ${mode === m ? s.toggleOn : ""}`}
              onClick={() => {
                setMode(m);
                setDraft(null);
              }}
            >
              {m === "murder" ? "Murder" : "Recruit"}
            </button>
          ))}
        </div>
      )}

      {task.team && task.team.length > 0 && (
        <div className={s.teamPicks}>
          <p className="eyebrow">Your fellow Traitors</p>
          <ul>
            {task.team.map((t) => (
              <li key={t.name}>
                <strong>{t.name}</strong>{" "}
                <span className="muted">
                  {t.picks.length ? `${t.mode === "recruit" ? "would recruit" : "picked"} ${listNames(t.picks)}` : "still choosing"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <PeopleGrid
        people={task.targets}
        chosen={picks}
        onPick={pick}
        label="Players"
        shielded={task.traitor && mode === "murder" ? task.shielded : null}
      />

      <div className={s.actionRow}>
        {locked ? (
          <Stamp />
        ) : (
          <HoldToConfirm disabled={busy || picks.length !== need} onConfirm={lock}>
            {task.mine ? "Change my pick" : "Lock in"}
            {need > 1 && picks.length !== need ? ` (${picks.length} of ${need})` : ""}
          </HoldToConfirm>
        )}
      </div>
    </section>
  );
}

/* ---------------- offer (recruitment letter) ---------------- */

export function OfferTask({ act }: Ctx) {
  const [busy, setBusy] = useState(false);
  const answer = async (accept: boolean) => {
    setBusy(true);
    await act({ type: "offer", accept });
    setBusy(false);
  };
  return (
    <section className={`${s.card} ${s.center}`}>
      <p className="eyebrow">A sealed letter</p>
      <h2 className={s.h}>The Traitors want you.</h2>
      <p className={s.msg}>Join them and you become a Traitor tonight. Refuse and you stay Faithful. Nobody else will know you were asked.</p>
      <div className={s.twoUp}>
        <button className="btn danger big" disabled={busy} onClick={() => answer(true)}>
          Join them
        </button>
        <button className="btn big" disabled={busy} onClick={() => answer(false)}>
          Refuse
        </button>
      </div>
    </section>
  );
}

/* ---------------- vote ---------------- */

export function VoteTask({ task, act }: { task: Of<"vote"> } & Ctx) {
  const [pending, setPending] = useState<string | null>(null);
  const chosen = pending ?? task.mine;
  async function vote(id: string) {
    if (id === task.mine) return;
    setPending(id);
    await act({ type: "vote", target: id });
    setPending(null);
  }
  return (
    <section className={s.card}>
      <h2 className={s.h}>{task.tie ? "Break the tie" : "Cast your vote"}</h2>
      <p className={s.msg}>
        {task.tie ? "Choose between the tied players." : "Tap who you want banished."} You can change it until the host closes voting.
      </p>
      <PeopleGrid people={task.candidates} chosen={chosen ? [chosen] : []} onPick={vote} label="Vote" />
      <div className={s.actionRow}>{task.mine && !pending ? <Stamp /> : <p className="muted">{pending ? "Sending…" : "No vote yet."}</p>}</div>
    </section>
  );
}

/* ---------------- fire of truth ---------------- */

export function FireTask({ task, act }: { task: Of<"fire"> } & Ctx) {
  const [busy, setBusy] = useState(false);
  const choose = async (choice: "end" | "banish") => {
    setBusy(true);
    await act({ type: "fire", choice });
    setBusy(false);
  };
  return (
    <section className={`${s.card} ${s.center}`}>
      <p className="eyebrow">The Fire of Truth</p>
      <h2 className={s.h}>Are the Traitors gone?</h2>
      <p className={s.msg}>If every Traitor is gone, end the game. If you have the slightest doubt, banish again.</p>
      <div className={s.twoUp}>
        {(["end", "banish"] as const).map((c) => (
          <button
            key={c}
            className={`btn big ${task.mine === c ? "primary" : ""}`}
            aria-pressed={task.mine === c}
            disabled={busy}
            onClick={() => choose(c)}
          >
            {c === "end" ? "End the game" : "Banish again"}
          </button>
        ))}
      </div>
      {task.mine && <Stamp />}
    </section>
  );
}

/* ---------------- ghost ---------------- */

export function GhostTask({ task, view, act }: { task: Of<"ghost"> } & Ctx) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const picks = draft ?? task.mine;
  const dirty = draft !== null && !same(draft, task.mine);
  const how = view.me.out?.how === "banished" ? "banished" : "murdered";
  return (
    <section className={s.card}>
      <p className="eyebrow">Ghost</p>
      <h2 className={s.h}>
        You were {how}
        {view.me.out ? ` in round ${view.me.out.r}` : ""}.
      </h2>
      <p className={s.msg}>
        No more votes, but you can still referee the missions. Name up to five people you think are Traitors; the room sees your guesses at the end.
      </p>
      <PeopleGrid
        people={task.candidates.filter((c) => picks.includes(c.id) || view.players.find((p) => p.id === c.id)?.status === "alive")}
        chosen={picks}
        label="Suspected Traitors"
        onPick={(id) => setDraft(picks.includes(id) ? picks.filter((x) => x !== id) : picks.length >= 5 ? picks : [...picks, id])}
      />
      <div className={s.actionRow}>
        {dirty ? (
          <button
            className="btn primary big block"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const ok = await act({ type: "ghost", picks });
              setBusy(false);
              if (ok) setDraft(null);
            }}
          >
            Save my guesses ({picks.length} of 5)
          </button>
        ) : task.mine.length ? (
          <Stamp label="Saved" />
        ) : null}
      </div>
      <Roster view={view} />
    </section>
  );
}

export function Roster({ view }: { view: PlayerView }) {
  return (
    <div className={s.roster}>
      <p className="eyebrow">The house</p>
      <ul>
        {view.players.map((p) => (
          <li key={p.id} className={p.status !== "alive" ? s.outName : ""}>
            {p.name}
            {(p.status !== "alive" || p.role) && (
              <span className={p.role === "traitor" ? "t-traitor" : "t-faithful"}>
                {" · "}
                {[p.status !== "alive" ? p.status : "", p.role === "traitor" ? "Traitor" : p.role ? "Faithful" : ""].filter(Boolean).join(", ")}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- trivia ---------------- */

const LETTERS = ["A", "B", "C", "D"];
const RING_R = 22;
const RING_C = 2 * Math.PI * RING_R;

export function TriviaTask({ task, act }: { task: Of<"trivia"> } & Ctx) {
  const [pending, setPending] = useState<number | null>(null);
  // Set once this phone sent an answer, so a late one reads as late rather than wrong.
  const [tried, setTried] = useState(false);
  const open = task.status === "question";
  const now = useServerNow(open, 100);
  const left = Math.max(0, task.deadline - now);
  const secs = Math.ceil(left / 1000);
  const frac = Math.min(1, left / (TRIVIA_SECONDS * 1000));
  // Once results are up, only the server's record counts: an unscored tap isn't shown as an answer.
  const mine = open ? (task.mine ?? pending) : task.mine;
  const closed = open && left <= 0;

  async function answer(i: number) {
    if (mine !== null || !open || closed) return;
    setPending(i);
    setTried(true);
    const ok = await act({ type: "trivia.answer", qid: task.question.id, choice: i });
    if (!ok) setPending(null);
  }

  return (
    <section className={s.card}>
      <div className={s.triviaTop}>
        <p className="eyebrow">
          Trivia Sprint · {task.index + 1} of {task.total}
        </p>
        {open ? (
          <div className={s.clock} aria-label={`${secs} seconds left`}>
            <svg viewBox="0 0 50 50" aria-hidden>
              <circle cx="25" cy="25" r={RING_R} className={s.clockTrack} />
              <circle
                cx="25"
                cy="25"
                r={RING_R}
                className={`${s.clockFill} ${secs <= 5 ? s.clockLow : ""}`}
                style={{ strokeDasharray: RING_C, strokeDashoffset: RING_C * (1 - frac) }}
              />
            </svg>
            <span className="tabular">{secs}</span>
          </div>
        ) : (
          <span className="chip">
            Score <strong>{task.myScore.toLocaleString()}</strong>
          </span>
        )}
      </div>
      <h2 className={s.q}>{task.question.q}</h2>
      <div className={s.answers}>
        {task.question.answers.map((a, i) => {
          const right = !open && i === task.correctIndex;
          const wrongMine = !open && i === mine && i !== task.correctIndex;
          return (
            <button
              key={i}
              type="button"
              className={`${s.answer} ${mine === i ? s.answerMine : ""} ${right ? s.answerRight : ""} ${wrongMine ? s.answerWrong : ""}`}
              disabled={!open || mine !== null || closed}
              aria-pressed={mine === i}
              onClick={() => answer(i)}
            >
              <span className={s.letter}>{LETTERS[i]}</span>
              {a}
            </button>
          );
        })}
      </div>
      <div className={s.actionRow}>
        {open ? (
          mine !== null ? (
            <Stamp />
          ) : closed ? (
            <p className="muted">Time&apos;s up.</p>
          ) : (
            <p className="muted">Faster right answers score more.</p>
          )
        ) : (
          <p className={task.correct ? s.verdictRight : s.verdictWrong} role="status">
            {task.late || (task.mine === null && tried)
              ? "Your answer arrived after the question closed."
              : mine === null
                ? "No answer this time."
                : task.correct
                  ? "Correct!"
                  : "Not this one."}{" "}
            Your score: {task.myScore.toLocaleString()}
          </p>
        )}
      </div>
    </section>
  );
}

/* ---------------- name that tune ---------------- */

/** Who's up for this song, and my points. The music plays on the host's speaker, never on a phone. */
export function TuneTask({ task, view }: { task: Of<"tune"> } & Ctx) {
  const running = task.status === "running";
  const others = task.names.filter((n) => n !== view.me.name);
  const double = running && !task.result && task.cycle === task.cycles;
  const r = task.result;
  return (
    <section className={s.card}>
      <p className="eyebrow">
        Name That Tune · {!running ? "the final board is on the TV" : r ? `Song ${r.song} of ${task.total}` : `Song ${task.song} of ${task.total}`}
      </p>
      <h2 className={s.h}>{!running ? "That's the music" : r ? (r.mine ? "You got it" : r.name ? `${r.name} got it` : "Nobody got it") : task.up ? "You're up" : "Eyes on the TV"}</h2>
      {running && r && <p className={s.msg}>{r.mine && r.points ? `+${r.points}. ` : ""}The next names come up when the host plays on.</p>}
      {running && !r && (
        <p className={s.msg}>
          {task.up
            ? `${others.length ? `You, ${listNames(others)}. ` : ""}First of you to shout the song scores. A wrong guess sits out the rest of it.`
            : `Up now: ${listNames(task.names)}.`}
        </p>
      )}
      <p className="muted" role="status">
        {double ? "Last time around: this song counts double. " : ""}Your score: {task.myScore}
      </p>
    </section>
  );
}

/* ---------------- game over ---------------- */

export function OverTask({ view }: { view: PlayerView }) {
  const f = view.final;
  const iWasTraitor = view.me.role === "traitor";
  const won = (view.winner === "traitors") === iWasTraitor;
  return (
    <section className={s.card}>
      <p className="eyebrow">Game over</p>
      <h2 className={`${s.h} ${view.winner === "traitors" ? "t-traitor" : "t-faithful"}`}>
        {view.winner === "traitors" ? "The Traitors win." : "The Faithful win."}
      </h2>
      <p className={s.msg}>
        {won ? "You won." : "You lost."} You were {iWasTraitor ? "a Traitor" : "Faithful"}.
      </p>
      {f && (
        <>
          <div className={s.reveal}>
            <p className="eyebrow">The Traitors</p>
            <ul>
              {f.traitors.map((t) => (
                <li key={t.name} className="t-traitor">
                  {t.name}
                  <span className="muted"> · {t.status === "alive" ? "survived" : `${t.status} in round ${t.outRound}`}</span>
                </li>
              ))}
            </ul>
          </div>
          {f.suspects.length > 0 && (
            <div className={s.reveal}>
              <p className="eyebrow">Most suspected at night</p>
              <ul>
                {f.suspects.map((x) => (
                  <li key={x.id}>
                    <span className={x.traitor ? "t-traitor" : ""}>{x.name}</span> <span className="muted">· {x.n}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {f.ghosts.length > 0 && (
            <div className={s.reveal}>
              <p className="eyebrow">Ghost predictions</p>
              <ul>
                {f.ghosts.map((g) => (
                  <li key={g.id}>
                    {g.name}{" "}
                    <span className="muted">
                      · {g.hits} of {g.picks} right
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <Roster view={view} />
    </section>
  );
}
