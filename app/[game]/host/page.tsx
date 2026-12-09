"use client";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CHARADES_SECONDS } from "@/lib/charades";
import { nextMurderLabel, SIDE_MISSION_DEFS, suggestRules } from "@/lib/content";
import { isRelay, relayFor } from "@/lib/packs";
import { listNames, post, STEP_NAMES, usePoll } from "@/lib/client";
import { TRIVIA_CATEGORIES } from "@/lib/trivia-bank";
import type { HostAction } from "@/lib/types";
import type { HostView } from "@/lib/views";
import { Countdown } from "../../Countdown";
import { HostSignIn } from "../../HostSignIn";
import { MissionPicker, NumberSettings, PlaylistField, SETTING_LABELS, SideMissionPicker, TriviaPicker } from "../../new/pickers";
import { useToast } from "../../Toast";
import s from "./host.module.css";

type Resp = { v: string; view?: HostView; none?: boolean };
type Action = HostAction;
type Run = (a: Action, opts?: { ok?: string }) => Promise<boolean>;
interface Ctx {
  v: HostView;
  run: Run;
  busy: boolean;
}

const nameOf = (v: HostView, id: string) => v.players.find((p) => p.id === id)?.name ?? "";
const alivePlayers = (v: HostView) => v.players.filter((p) => p.status === "alive");
const splitNames = (t: string) =>
  t
    .split(/[\n,]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/** The one "next" action for this stage. */
function primary(v: HostView): { label: string; action: Action } | null {
  const t = v.trivia;
  switch (v.stage) {
    case "lobby":
      return { label: `Deal roles (${v.players.filter((p) => p.joined).length} of ${v.players.length} in)`, action: { type: "deal" } };
    case "reveal":
      return { label: `Start the game (${v.players.filter((p) => p.seen).length} of ${v.players.length} have looked)`, action: { type: "start" } };
    case "welcome":
      return { label: "Begin round 1", action: { type: "begin" } };
    case "trivia":
      // An open question closes itself when its time runs out.
      if (t?.status === "results")
        return t.index + 1 < t.total
          ? { label: `Next question (${t.index + 2} of ${t.total})`, action: { type: "trivia.advance" } }
          : { label: "End the sprint", action: { type: "trivia.advance" } };
      return null;
    case "tune":
      // Each song is scored from the Mission panel: one of the names up, or Nobody.
      return null;
    case "charades": {
      const c = v.charades!;
      const up = c.order[c.turnIndex];
      if (c.status === "rules") return { label: `Begin turn (Team ${c.order[0]})`, action: { type: "charades.begin" } };
      if (c.status === "tiebreak") return { label: `Begin tiebreak (Team ${c.order[0]})`, action: { type: "charades.begin" } };
      if (c.status === "ready") return { label: `Start the clock (Team ${up})`, action: { type: "charades.go" } };
      if (c.status === "turn") return { label: `End turn (Team ${up})`, action: { type: "charades.endTurn" } };
      if (c.status === "between")
        return c.turnIndex + 1 < c.order.length
          ? { label: `Next team (Team ${c.order[c.turnIndex + 1]})`, action: { type: "charades.nextTeam" } }
          : { label: `Finish ${relayFor(c.mission).short}`, action: { type: "charades.finish" } };
      return { label: "Go to the Round Table", action: { type: "goto.roundtable" } };
    }
    case "mission":
      if (t && t.status === "done" && !t.awarded) return { label: "Award Shields and the Dagger", action: { type: "trivia.finish" } };
      return { label: "Go to the Round Table", action: { type: "goto.roundtable" } };
    case "roundtable.discuss":
      return { label: "Open voting", action: { type: "rt.openVoting" } };
    case "roundtable.voting":
      return { label: `Close voting (${v.rt.voted.length} of ${v.rt.voters.length})`, action: { type: "rt.closeVoting" } };
    case "roundtable.revealing":
      return v.rt.shown.length < v.rt.total
        ? { label: `Reveal next vote (${v.rt.shown.length + 1} of ${v.rt.total})`, action: { type: "rt.revealNext" } }
        : { label: "Banish", action: { type: "rt.banish" } };
    case "roundtable.lots":
      return { label: `Draw lots (${v.rt.tie.length} names)`, action: { type: "rt.drawLots" } };
    case "roundtable.banished":
      return { label: "Reveal allegiance", action: { type: "rt.revealRole" } };
    case "roundtable.revealed":
      return { label: "Continue", action: { type: "rt.continue" } };
    case "night":
      return { label: `Seal the night (${v.night?.done.length ?? 0} of ${v.night?.total ?? 0})`, action: { type: "night.seal" } };
    case "breakfast": {
      const b = v.breakfast;
      if (!b || b.done) return { label: "Continue", action: { type: "breakfast.continue" } };
      const label = b.total ? `Reveal ${nextMurderLabel(b.revealed, b.total)} on the TV` : "Reveal breakfast on the TV";
      return { label, action: { type: "breakfast.reveal" } };
    }
    case "fire":
      return { label: `Read the verdict (${v.fire?.voted.length ?? 0} of ${v.fire?.total ?? 0})`, action: { type: "fire.verdict" } };
    default:
      return null;
  }
}

function stageLabel(v: HostView) {
  if (v.phase === "lobby") return "Lobby";
  if (v.phase === "reveal") return "Roles dealt";
  if (v.phase === "welcome") return "Welcome";
  if (v.phase === "over") return "Game over";
  const step = v.step === "roundtable" && v.inFireLoop ? "Fire of Truth" : STEP_NAMES[v.step];
  const sub = v.step === "roundtable" ? ` · ${v.rt.stage}` : v.stage === "trivia" ? " · Trivia" : v.stage === "tune" ? " · Name That Tune" : v.stage === "charades" ? ` · ${relayFor(v.charades?.mission).short}` : "";
  return `Round ${v.round} · ${step}${sub}`;
}

export default function Host() {
  const { game: slug } = useParams<{ game: string }>();
  const router = useRouter();
  const { data, status, refresh } = usePoll<Resp>("/api/host/state", 2000);
  const { show: toast, node: toastNode } = useToast();
  const [busy, setBusy] = useState(false);
  const [narration, setNarration] = useState<string | null>(null);
  // The revision this screen is showing. A second host device that already acted moves it on the
  // server, and the server refuses an action sent from an older one.
  const rev = useRef<string | undefined>(undefined);
  const shownRev = data?.view?.rev;
  useEffect(() => {
    // A poll that left before the last action can land after it; never step back within a game.
    const [g, n] = (shownRev ?? "").split(":");
    const [cg, cn] = (rev.current ?? "").split(":");
    if (g === cg && Number(n) < Number(cn)) return;
    rev.current = shownRev;
  }, [shownRev]);

  const run = useCallback<Run>(
    async (a, opts) => {
      setBusy(true);
      const r = await post("/api/host/action", rev.current === undefined ? a : { ...a, expectV: rev.current });
      setBusy(false);
      if (!r.ok) {
        toast(r.error ?? "That didn't go through.");
        if (r.status === 409) refresh();
        return false;
      }
      // The next tap can go out before the next poll lands; it must carry this action's revision.
      if (typeof r.rev === "string") rev.current = r.rev;
      if ((r as { ended?: boolean }).ended) {
        router.replace("/");
        return true;
      }
      setNarration(r.narration ?? null);
      if (opts?.ok) toast(opts.ok, "info");
      refresh();
      return true;
    },
    [refresh, toast, router],
  );

  if (status === "signed-out") return <HostSignIn title="Host" game={slug} onDone={() => refresh()} />;
  // This device holds another game's host session: it needs this game's PIN to switch.
  if (data?.view && data.view.id !== slug) return <HostSignIn title="Host" game={slug} signedInTo={data.view.id} onDone={() => refresh()} />;
  if (!data)
    return (
      <main className={s.loading}>
        <div className="candle" aria-hidden />
      </main>
    );

  const v = data.view;
  const next = v ? primary(v) : null;
  const ctx = v ? { v, run, busy } : null;

  // Two columns on a tablet: what the host reads on the left (the script, then the folded reference
  // lists), what the host does on the right (the stage, the lobby codes, the tokens, the bar). On a
  // phone both columns dissolve into one list in the order the stage needs them.
  return (
    <main className={s.page}>
      <header className={s.header}>
        <div>
          <p className="eyebrow">Host</p>
          <p className={s.stage}>{v ? stageLabel(v) : "No game yet"}</p>
        </div>
      </header>
      {status === "offline" && <p className={s.offline}>Reconnecting…</p>}

      <div className={s.readCol}>
        {v?.script ? (
          <ReadAloud script={v.script} />
        ) : (
          narration && <ReadAloud script={{ title: "Read aloud", lines: [narration], cue: null }} />
        )}
        {ctx && ctx.v.allegiance && <Allegiance v={ctx.v} />}
        {ctx && ctx.v.phase !== "lobby" && <Codes {...ctx} toast={toast} collapsed />}
        {ctx && ctx.v.phase !== "lobby" && <GameSettings v={ctx.v} />}
        {ctx && ctx.v.phase !== "lobby" && <Links {...ctx} toast={toast} collapsed />}
      </div>

      <div className={s.panels}>
        {!v && <Ended />}
        {ctx && ctx.v.phase === "lobby" && <Links {...ctx} toast={toast} />}
        {ctx && ctx.v.signups && <SignUps {...ctx} />}
        {ctx && ctx.v.phase === "lobby" && <Setup {...ctx} />}
        {ctx && ctx.v.phase === "lobby" && <Codes {...ctx} toast={toast} />}
        {ctx && (ctx.v.phase === "reveal" || ctx.v.phase === "welcome") && <Seen v={ctx.v} />}
        {/* During a mission the side mission is only "say nothing": the mission's own controls come first. */}
        {ctx && ctx.v.sticker.live && ctx.v.step !== "mission" && <PlainSight {...ctx} />}
        {ctx && ctx.v.phase === "play" && ctx.v.step === "mission" && <Mission {...ctx} />}
        {ctx && ctx.v.sticker.live && ctx.v.step === "mission" && <PlainSight {...ctx} />}
        {ctx && ctx.v.phase === "play" && ctx.v.step === "roundtable" && <RoundTable {...ctx} />}
        {ctx && ctx.v.phase === "play" && ctx.v.step === "night" && <Night {...ctx} />}
        {ctx && ctx.v.phase === "play" && ctx.v.step === "breakfast" && <Breakfast v={ctx.v} />}
        {ctx && ctx.v.phase === "play" && ctx.v.step === "fire" && <Fire {...ctx} />}
        {ctx && ctx.v.phase === "over" && <Over v={ctx.v} />}
        {ctx && ctx.v.phase === "play" && <Tokens {...ctx} />}
        {v && <Safety v={v} run={run} busy={busy} refresh={refresh} />}
      </div>

      <div className={s.bar}>
        <div className={s.barRow}>
          {v && <UndoButton v={v} run={run} busy={busy} />}
          {next ? (
            <button className={`btn primary big block ${s.barMain}`} disabled={busy} onClick={() => run(next.action)}>
              {next.label}
            </button>
          ) : (
            <p className={`${s.barHint} ${s.barMain}`}>
              {!v
                ? "This game has ended."
                : v.phase === "over"
                  ? "Game over. Start a second game below."
                  : v.trivia?.status === "question"
                    ? `Question ${v.trivia.index + 1} closes on its own (${v.trivia.answered} answered)`
                    : v.tune?.status === "running"
                      ? `Song ${v.tune.song} of ${v.tune.total}: tap who got it above`
                      : "Waiting…"}
            </p>
          )}
        </div>
      </div>
      {toastNode}
    </main>
  );
}

/* ---------------- read aloud ---------------- */

/** The host's script for this moment: read it, then tap the bar below. */
function ReadAloud({ script }: { script: NonNullable<HostView["script"]> }) {
  return (
    <section className={s.script} aria-live="polite">
      <p className="eyebrow">{script.title}</p>
      {script.lines.map((line, i) => (
        <p key={i} className={s.scriptLine}>
          {line}
        </p>
      ))}
      {script.cue && <p className={s.scriptCue}>{script.cue}</p>}
    </section>
  );
}

/* ---------------- undo ---------------- */

const UNDO_CONFIRM_MS = 5000;

/** One tap arms it, a second tap within five seconds reverts the last host action. */
function UndoButton({ v, run, busy }: Ctx) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), UNDO_CONFIRM_MS);
    return () => clearTimeout(id);
  }, [armed]);
  // A new state (another host acted, or the undo landed) disarms it, so the next tap asks again.
  useEffect(() => setArmed(false), [v.rev]);
  return (
    <div className={s.undoWrap}>
      {armed && (
        <p className={s.undoHint} role="status">
          {v.undoLabel}
        </p>
      )}
      <button
        type="button"
        className={`btn big ${armed ? "danger" : ""} ${s.undo}`}
        disabled={!v.canUndo || busy}
        title={v.undoLabel || "Nothing to undo"}
        aria-label={armed ? `Tap again to confirm. ${v.undoLabel}` : v.undoLabel || "Nothing to undo"}
        onClick={() => {
          if (!armed) return setArmed(true);
          setArmed(false);
          void run({ type: "undo" });
        }}
      >
        {armed ? "Tap again to undo" : "Undo"}
      </button>
    </div>
  );
}

/* ---------------- setup ---------------- */

/** The game under this address is gone: it expired a week after its last host action, or the host closed it. */
function Ended() {
  return (
    <section className={s.panel}>
      <h2 className={s.h}>This game has ended</h2>
      <p className="muted">Games close a week after the host last touched them, or when the host closes them. The address is free again.</p>
      <a className="btn primary block" href="/new">
        Create a new game
      </a>
    </section>
  );
}

/** Where the host screen and the TV live, and the PIN that opens the host screen on another device. */
function Links({ v, run, busy, toast, collapsed }: Ctx & { toast: (m: string, k?: "error" | "info") => void; collapsed?: boolean }) {
  const [origin, setOrigin] = useState("");
  const [newPin, setNewPin] = useState("");
  const digits = newPin.replace(/\D/g, "");
  useEffect(() => setOrigin(window.location.origin), []);
  async function copy(t: string) {
    try {
      await navigator.clipboard.writeText(t);
      toast("Copied.", "info");
    } catch {
      toast("Couldn't copy. Press and hold the link to copy it instead.");
    }
  }
  const bare = origin.replace(/^https?:\/\//, "");
  const host = `${bare}${v.links.host}`;
  const tv = `${bare}${v.links.tv}`;
  const guests = `${bare}/${v.id}`;
  const pin = `${v.links.pin.slice(0, 3)} ${v.links.pin.slice(3)}`;
  const body = (
    <div className={s.sub}>
      <p className="lbl">Host screen</p>
      <p className={s.codeText}>
        {host} · PIN <strong>{pin}</strong>
      </p>
      <div className={s.row}>
        <button className="btn small" onClick={() => copy(`${origin}${v.links.host} PIN ${pin}`)}>
          Copy
        </button>
        <span className="muted">Open the address on any phone and type the PIN. Give it only to a co-host.</span>
      </div>
      <details className={s.fold}>
        <summary className={s.summary}>Change the PIN</summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run({ type: "pin.set", pin: digits }, { ok: `The host PIN is now ${digits.slice(0, 3)} ${digits.slice(3)}.` })) setNewPin("");
          }}
        >
          <label className="lbl" htmlFor="new-pin">
            New PIN, six digits
          </label>
          <div className={s.row}>
            <input id="new-pin" className={`field ${s.grow}`} value={newPin} inputMode="numeric" maxLength={7} placeholder="000 000" autoComplete="off" onChange={(e) => setNewPin(e.target.value)} />
            <button className="btn" disabled={busy || digits.length !== 6}>
              Save
            </button>
          </div>
          <p className="muted">Anyone with the PIN sees who the Traitors are, so pick one the room won&apos;t guess. Phones already on this screen stay signed in.</p>
        </form>
      </details>
      <p className="lbl">TV</p>
      <p className={s.codeText}>{tv}</p>
      <div className={s.row}>
        <button className="btn small" onClick={() => copy(`${origin}${v.links.tv}`)}>
          Copy
        </button>
        <span className="muted">Open on the laptop plugged into the TV. No sign-in.</span>
      </div>
      <p className="lbl">Guests</p>
      <p className={s.codeText}>{guests}</p>
      <p className="muted">
        {v.signups === "open"
          ? "The TV shows this address as a QR code. Guests scan it and type their first name; nobody needs a code."
          : "The TV shows this address with every guest's code until they're in. Guests can also tap the link in their text."}
      </p>
      <p className="muted">
        Not sure what comes next?{" "}
        <a href="/how-to-host" target="_blank" rel="noreferrer">
          Read how to host
        </a>
        .
      </p>
    </div>
  );
  if (collapsed) {
    return (
      <details className={`${s.panel} ${s.oSettings}`}>
        <summary className={s.summary}>Links</summary>
        {body}
      </details>
    );
  }
  return (
    <section className={s.panel}>
      <h2 className={s.h}>Links</h2>
      {body}
    </section>
  );
}

/**
 * The door of a game guests sign themselves into: open or closed, who is in, the rules that suit
 * this many players, and a way to add a guest who can't sign up on a phone of their own.
 */
function SignUps({ v, run, busy }: Ctx) {
  const [name, setName] = useState("");
  const open = v.signups === "open";
  const n = v.players.length;
  const want = suggestRules(n);
  const st = v.settings;
  const differs = st.traitors !== want.traitors || st.murders !== want.murders || st.banishments !== want.banishments || st.endgameAt !== want.endgameAt;
  return (
    <section className={s.panel}>
      <h2 className={s.h}>Sign-ups</h2>
      <p>
        {open
          ? `Open. ${n} in so far. Guests scan the TV and type their first name.`
          : `Closed at ${n}. Nobody new can sign up; guests already in keep their seats.`}
      </p>
      <div className={s.row}>
        <button
          className={open ? "btn" : "btn ghost"}
          disabled={busy}
          onClick={() => run({ type: "settings.set", settings: { selfJoin: !open } }, { ok: open ? "Sign-ups closed." : "Sign-ups open again." })}
        >
          {open ? "Close sign-ups" : "Reopen sign-ups"}
        </button>
        <span className="muted">{open ? "Close them when the room is ready, then set the rules and deal." : "Dealing the roles closes them for this game."}</span>
      </div>
      <div className={s.sub}>
        <p className="lbl">Rules for {n} players</p>
        {n < 5 ? (
          <p className="muted">You need at least 5 players to deal. {5 - n} more to go.</p>
        ) : (
          <>
            <p className="muted">
              Suggested: {want.traitors} {want.traitors === 1 ? "Traitor" : "Traitors"}, {want.murders} murdered a night, {want.banishments} banished at each Round
              Table, Fire of Truth at {want.endgameAt} left.{" "}
              {differs
                ? `Set now: ${st.traitors} ${st.traitors === 1 ? "Traitor" : "Traitors"}, ${st.murders} a night, ${st.banishments} a table, Fire at ${st.endgameAt}.`
                : "That's what is set."}
            </p>
            {differs && (
              <button className="btn" disabled={busy} onClick={() => run({ type: "settings.set", settings: want }, { ok: `Rules set for ${n} players.` })}>
                Use the suggested rules
              </button>
            )}
          </>
        )}
      </div>
      <form
        className={s.sub}
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run({ type: "roster.add", name }, { ok: `${name.trim()} is on the list. Their code is under Codes.` })) setName("");
        }}
      >
        <label className="lbl" htmlFor="add-guest">
          Add a guest yourself
        </label>
        <div className={s.row}>
          <input id="add-guest" className={`field ${s.grow}`} value={name} maxLength={30} placeholder="Name" autoComplete="off" onChange={(e) => setName(e.target.value)} />
          <button className="btn" disabled={busy || !name.trim()}>
            Add
          </button>
        </div>
        <p className="muted">For someone without a phone handy. They get a code, shown on the TV until they use it. To take a name off, use Safety below.</p>
      </form>
    </section>
  );
}

function Setup({ v, run, busy }: Ctx) {
  const current = v.players.map((p) => p.name).join("\n");
  const [names, setNames] = useState(current);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setNames(current);
  }, [current, dirty]);
  const list = splitNames(names);
  // With sign-ups, names arrive one at a time from the door; a saved list here could drop one that
  // landed while the host was typing. The Sign-ups panel adds and Safety removes instead.
  if (v.signups)
    return (
      <section className={s.panel}>
        <h2 className={s.h}>Setup</h2>
        <Settings v={v} run={run} busy={busy} />
      </section>
    );
  return (
    <section className={s.panel}>
      <h2 className={s.h}>Setup</h2>
      <label className="lbl" htmlFor="names">
        Guest names, one per line ({list.length})
      </label>
      <textarea
        id="names"
        name="names"
        className="field"
        value={names}
        rows={8}
        onChange={(e) => {
          setNames(e.target.value);
          setDirty(true);
        }}
      />
      <div className={s.row}>
        <button
          className="btn"
          disabled={busy || list.length < 3 || !dirty}
          onClick={async () => {
            const ok = await run({ type: "roster.set", names: list }, { ok: "Names saved." });
            if (ok) setDirty(false);
          }}
        >
          Save names
        </button>
        <span className="muted">Codes stay the same for names already on the list.</span>
      </div>
      <Settings v={v} run={run} busy={busy} />
    </section>
  );
}

const missionName = (id: string) => ({ trivia: "Trivia Sprint", flipcup: "Flip Cup", charades: "Charades Relay", headsup: "Heads Up", tune: "Name That Tune" })[id] ?? id;
const sideName = (id: string) => SIDE_MISSION_DEFS.find((d) => d.id === id)?.name ?? id;
const categoryName = (id: string) => TRIVIA_CATEGORIES.find((c) => c.id === id)?.name ?? id;

/** The settings in force, read-only, once the roles are dealt. */
function GameSettings({ v }: { v: HostView }) {
  const st = v.settings;
  return (
    <details className={`${s.panel} ${s.oSettings}`}>
      <summary className={s.summary}>Game settings</summary>
      <dl className={s.readSettings}>
        {SETTING_LABELS.map((n) => (
          <div key={n.key}>
            <dt>{n.label}</dt>
            <dd>{st[n.key]}</dd>
          </div>
        ))}
        <div>
          <dt>Recruitment</dt>
          <dd>{st.recruitment ? "On" : "Off"}</dd>
        </div>
        <div>
          <dt>Missions</dt>
          <dd>{st.missions.map(missionName).join(", ")}</dd>
        </div>
        <div>
          <dt>Secret missions</dt>
          <dd>{st.sideMissions.some(Boolean) ? st.sideMissions.map((id, i) => (id ? `R${i + 2} ${sideName(id)}` : null)).filter(Boolean).join(", ") : "None"}</dd>
        </div>
        {st.sideMissions.some(Boolean) && (
          <div>
            <dt>Watcher</dt>
            <dd>{st.watcher || "The host"}</dd>
          </div>
        )}
        {st.missions.includes("trivia") && (
          <div>
            <dt>Trivia</dt>
            <dd>{st.triviaCategories.length ? st.triviaCategories.map(categoryName).join(", ") : "Every category"}</dd>
          </div>
        )}
      </dl>
    </details>
  );
}

/** Everything the wizard asked, editable until the deal. Each change saves on its own. */
function Settings({ v, run, busy }: Ctx) {
  const st = v.settings;
  const [playlist, setPlaylist] = useState(st.playlistUrl);
  const [title, setTitle] = useState(st.title);
  useEffect(() => setPlaylist(st.playlistUrl), [st.playlistUrl]);
  useEffect(() => setTitle(st.title), [st.title]);
  const set = (patch: Partial<HostView["settings"]>) => void run({ type: "settings.set", settings: patch });
  return (
    <div className={s.settings}>
      <details className={s.fold} open>
        <summary className={s.summary}>Rules</summary>
        <NumberSettings value={st} onChange={set} players={v.players.length} disabled={busy} commit="blur" />
        <label className={s.setting}>
          <span>Recruitment</span>
          <input type="checkbox" name="recruitment" checked={st.recruitment} disabled={busy} onChange={(e) => set({ recruitment: e.target.checked })} />
        </label>
        <label className="lbl" htmlFor="title">
          What the TV calls the game
        </label>
        <input
          id="title"
          className="field"
          value={title}
          maxLength={40}
          disabled={busy}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title !== st.title && set({ title })}
        />
      </details>
      <details className={s.fold}>
        <summary className={s.summary}>Missions ({st.missions.length})</summary>
        <MissionPicker value={st.missions} onChange={(missions) => set({ missions })} disabled={busy} />
      </details>
      <details className={s.fold}>
        <summary className={s.summary}>Secret missions</summary>
        <SideMissionPicker
          rounds={st.rounds}
          value={st.sideMissions}
          onChange={(sideMissions) => set({ sideMissions })}
          watcher={st.watcher}
          onWatcher={(watcher) => watcher !== st.watcher && set({ watcher })}
          disabled={busy}
        />
      </details>
      {st.missions.includes("trivia") && (
        <details className={s.fold}>
          <summary className={s.summary}>Trivia categories ({st.triviaCategories.length || "all"})</summary>
          <TriviaPicker value={st.triviaCategories} onChange={(triviaCategories) => set({ triviaCategories })} disabled={busy} />
        </details>
      )}
      {st.missions.includes("tune") && (
        <details className={s.fold}>
          <summary className={s.summary}>Name That Tune playlist</summary>
          <PlaylistField value={playlist} onChange={setPlaylist} disabled={busy} />
          <button className="btn small" disabled={busy || playlist === st.playlistUrl} onClick={() => set({ playlistUrl: playlist })}>
            Save playlist
          </button>
        </details>
      )}
    </div>
  );
}

function Codes({ v, run, busy, toast, collapsed }: Ctx & { toast: (m: string, k?: "error" | "info") => void; collapsed?: boolean }) {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const text = (code: string) => `Your Traitors code is ${code}. Tap to join: ${origin}/j/${code}`;
  async function copy(t: string) {
    try {
      await navigator.clipboard.writeText(t);
      toast("Copied.", "info");
    } catch {
      toast("Couldn't copy. Press and hold the text to copy it instead.");
    }
  }
  const joined = v.players.filter((p) => p.joined).length;
  const body = (
    <>
      <ul className={s.codes}>
        {v.players.map((p) => (
          <CodeRow key={p.id} p={p} text={text(p.code)} copy={copy} run={run} busy={busy} />
        ))}
      </ul>
      {v.removed.length > 0 && (
        <div className={s.sub}>
          <p className="lbl">Signed out</p>
          <ul className={s.holders}>
            {v.removed.map((p) => (
              <li key={p.id}>
                <span>{p.name}</span>
                <button className="btn small" disabled={busy} onClick={() => run({ type: "player.restore", pid: p.id }, { ok: `${p.name} is back on the list.` })}>
                  Bring back
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
  if (collapsed) {
    return (
      <details className={`${s.panel} ${s.oCodes}`}>
        <summary className={s.summary}>
          Guest codes ({joined} of {v.players.length} joined)
        </summary>
        {body}
      </details>
    );
  }
  return (
    <section className={`${s.panel} ${s.oCodes}`}>
      <h2 className={s.h}>Codes</h2>
      {v.signups ? (
        <p className="muted">
          {joined} of {v.players.length} are in. A guest who signed up is in already; their code here gets them back if their page closes or their phone dies.
        </p>
      ) : (
        <p className="muted">
          {joined} of {v.players.length} have joined. Text each guest their line, or{" "}
          <a href={`/${v.id}/host/cards`} target="_blank" rel="noreferrer">
            print cards
          </a>{" "}
          to hand out.
        </p>
      )}
      {body}
    </section>
  );
}

function CodeRow({ p, text, copy, run, busy }: { p: HostView["players"][number]; text: string; copy: (t: string) => void; run: Run; busy: boolean }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(p.name);
  const [confirmCode, setConfirmCode] = useState(false);
  return (
    <li className={s.codeRow}>
      <div className={s.codeHead}>
        <strong>{p.name}</strong>
        <span className={p.joined ? s.ok : "muted"}>{p.joined ? "Joined" : "Not yet"}</span>
      </div>
      <p className={s.codeText}>{text}</p>
      {editing ? (
        <form
          className={s.row}
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run({ type: "roster.rename", pid: p.id, name }, { ok: "Name saved. Same code." })) setEditing(false);
          }}
        >
          <input className={`field ${s.grow}`} name="rename" aria-label={`New name for ${p.name}`} value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
          <button className="btn small" disabled={busy || !name.trim()}>
            Save
          </button>
          <button type="button" className="btn small ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      ) : confirmCode ? (
        <div className={s.row}>
          <span className="muted">The old code and any phone using it stop working.</span>
          <button
            className="btn small danger"
            disabled={busy}
            onClick={async () => (await run({ type: "player.regenerateCode", pid: p.id }, { ok: `New code for ${p.name}. Text it again.` })) && setConfirmCode(false)}
          >
            New code
          </button>
          <button className="btn small ghost" onClick={() => setConfirmCode(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className={s.row}>
          <button className="btn small" onClick={() => copy(text)}>
            Copy
          </button>
          <button
            className="btn small ghost"
            onClick={() => {
              setName(p.name);
              setEditing(true);
            }}
          >
            Rename
          </button>
          <button className="btn small ghost" onClick={() => setConfirmCode(true)}>
            New code
          </button>
        </div>
      )}
    </li>
  );
}

function Seen({ v }: { v: HostView }) {
  const waiting = v.players.filter((p) => !p.seen);
  return (
    <section className={s.panel}>
      <h2 className={s.h}>Role reveal</h2>
      <p>{waiting.length ? `Still to look: ${listNames(waiting.map((p) => p.name))}.` : "Everyone has seen their role."}</p>
    </section>
  );
}

/** Who is what, for the hosts' eyes. Collapsed by default so a glance at the host phone shows nothing. */
function Allegiance({ v }: { v: HostView }) {
  const all = v.allegiance ?? [];
  const group = (role: "traitor" | "faithful") => all.filter((p) => p.role === role);
  const Row = ({ p }: { p: (typeof all)[number] }) => (
    <li className={p.status !== "alive" ? s.outRow : undefined}>
      <span>{p.name}</span>
      <span className="muted">
        {p.status === "banished" ? "Banished" : p.status === "murdered" ? "Murdered" : p.recruited ? `Recruited R${p.recruited}` : ""}
      </span>
    </li>
  );
  const traitors = group("traitor");
  const alive = traitors.filter((p) => p.status === "alive").length;
  return (
    <details className={`${s.panel} ${s.oAllegiance}`}>
      <summary className={s.summary}>
        Allegiances ({alive} of {traitors.length} Traitors still in)
      </summary>
      <p className="muted">Hosts only. Nothing here reaches the TV or any phone.</p>
      <div className={s.allegiance}>
        <div>
          <h3 className={s.allegianceH}>Traitors</h3>
          <ul className={s.allegianceList}>{traitors.map((p) => <Row key={p.id} p={p} />)}</ul>
        </div>
        <div>
          <h3 className={s.allegianceH}>Faithful</h3>
          <ul className={s.allegianceList}>{group("faithful").map((p) => <Row key={p.id} p={p} />)}</ul>
        </div>
      </div>
    </details>
  );
}

/* ---------------- mission ---------------- */

function Mission({ v, run, busy }: Ctx) {
  const t = v.trivia;
  return (
    <section className={s.panel}>
      <h2 className={s.h}>Mission</h2>
      <div className={s.choices}>
        {v.missions.map((m) => (
          <button
            key={m.id}
            className={`btn ${v.missionId === m.id ? "primary" : ""}`}
            disabled={busy || (!!t && t.status !== "done") || (!!v.charades && v.charades.status !== "done") || v.tune?.status === "running"}
            onClick={() => run({ type: "mission.pick", id: m.id })}
          >
            {m.name}
            {v.usedMissions.includes(m.id) && v.missionId !== m.id ? " (played)" : ""}
          </button>
        ))}
      </div>

      {v.missionId === "trivia" && <TriviaControls v={v} run={run} busy={busy} />}

      {v.missionId === "tune" && <TuneControls v={v} run={run} busy={busy} />}

      {v.missionId === "flipcup" && (
        <>
          <TeamDeal v={v} run={run} busy={busy} />
          {v.teams.length > 0 && <TeamResult v={v} run={run} busy={busy} />}
        </>
      )}

      {isRelay(v.missionId) && <CharadesControls v={v} run={run} busy={busy} />}

      {v.missionId !== "trivia" && v.missionId !== "tune" && !isRelay(v.missionId) && <TimerControls v={v} run={run} busy={busy} presets={[1, 2, 5]} />}
    </section>
  );
}

/** About four to a team by default; the host can pick another count. */
function TeamDeal({ v, run, busy }: Ctx) {
  const alive = alivePlayers(v).length;
  const auto = Math.max(2, Math.round(alive / 4));
  const [count, setCount] = useState(auto);
  useEffect(() => setCount(auto), [auto]);
  return (
    <div className={s.row}>
      <label className={s.setting}>
        <span>Teams</span>
        <input
          className={`field ${s.num}`}
          type="number"
          inputMode="numeric"
          name="team-count"
          min={2}
          max={8}
          value={count}
          onChange={(e) => setCount(Number(e.target.value))}
        />
      </label>
      <button className="btn" disabled={busy || count < 2} onClick={() => run({ type: "teams.deal", count })}>
        {v.teams.length ? "Re-deal teams" : "Deal teams"}
      </button>
      <span className="muted">
        {alive} playing, about {Math.ceil(alive / Math.max(2, count))} a team.
      </span>
    </div>
  );
}

/* ---------------- charades ---------------- */

const CHARADES_CHOICES = [60, 90, 120];

/**
 * Reverse charades (or Heads Up, the same relay with words described aloud), one team at a time. The title is echoed here small so the host can judge a
 * guess; the TV shows it big. Begin, Start the clock, End turn, Next team, and Finish live on the bar
 * below. Pause sits here: it holds the clock for an argument or a spill, and Got it and Pass still count.
 */
function CharadesControls({ v, run, busy }: Ctx) {
  const c = v.charades;
  const relay = relayFor(c ? c.mission : v.missionId);
  const [seconds, setSeconds] = useState(CHARADES_SECONDS);
  if (!c) {
    const three = v.teams.length === 3;
    return (
      <div className={s.sub}>
        <div className={s.row}>
          <button className="btn" disabled={busy} onClick={() => run({ type: "teams.deal", count: 3 })}>
            {three ? "Re-deal 3 teams" : "Deal 3 teams"}
          </button>
          <span className="muted">Each team picks its own guesser.</span>
        </div>
        {v.teams.length > 0 && <TeamList v={v} />}
        <p className="lbl" id="charades-seconds">
          Seconds a team
        </p>
        <div className={s.choices} role="group" aria-labelledby="charades-seconds">
          {CHARADES_CHOICES.map((n) => (
            <button key={n} className={`btn small ${seconds === n ? "primary" : ""}`} aria-pressed={seconds === n} onClick={() => setSeconds(n)}>
              {n} s
            </button>
          ))}
        </div>
        <button className="btn primary block" disabled={busy || !three} onClick={() => run({ type: "charades.start", seconds })}>
          Start {relay.short}
        </button>
      </div>
    );
  }
  const up = c.order[c.turnIndex];
  const winner = c.status === "done" ? v.teams.find((t) => t.name === c.winner) : undefined;
  return (
    <div className={s.sub}>
      {c.status === "rules" && <p>The rules are on the TV. Read them aloud, then tap Begin turn.</p>}
      {c.status === "ready" && (
        <p>
          {c.tied.length ? "Tiebreak · " : ""}Team {up} is getting in position. Start the clock when the guesser&apos;s back is to the TV.
        </p>
      )}
      {c.status === "turn" && (
        <>
          <p className={s.charHead}>
            <span>
              {c.tied.length ? "Tiebreak · " : ""}Team {up}
              {c.pausedMs != null ? " · Paused" : ""}
            </span>
            {v.timer && <Countdown timer={v.timer} className={s.clock} />}
          </p>
          <p className={s.charEcho}>
            On the TV: <strong>{c.current ?? `Out of ${relay.unit}s`}</strong>
          </p>
          <div className={s.charCalls}>
            <button className={`btn primary ${s.charCall}`} disabled={busy} onClick={() => run({ type: "charades.got" })}>
              Got it
            </button>
            <button className={`btn ${s.charCall}`} disabled={busy} onClick={() => run({ type: "charades.pass" })}>
              Pass
            </button>
          </div>
          {c.pausedMs != null ? (
            <button className="btn block" disabled={busy} onClick={() => run({ type: "charades.resume" })}>
              Resume
            </button>
          ) : (
            <button className="btn block" disabled={busy} onClick={() => run({ type: "charades.pause" })}>
              Pause
            </button>
          )}
        </>
      )}
      {c.status === "tiebreak" && <p>Tied: {listNames(c.tied.map((t) => `Team ${t}`))}. {c.seconds} seconds each.</p>}
      {c.status === "done" && (
        <p>
          Team {c.winner} wins {relay.short}, Team {v.missionSecond} comes second. Every winner got a Shield and one runner-up got the
          Dagger, quietly.
        </p>
      )}
      <ol className={s.charScores} aria-label={`${relay.short} scores`}>
        {Object.entries(c.scores).map(([team, n]) => (
          <li key={team} className={team === up && c.status === "turn" ? s.won : ""}>
            <span>Team {team}</span> <strong>{n}</strong>
          </li>
        ))}
      </ol>
      {winner && <TeamList v={v} />}
    </div>
  );
}

function TeamList({ v }: { v: HostView }) {
  return (
    <ul className={s.teams}>
      {v.teams.map((t) => (
        <li key={t.name} className={v.missionWinner === t.name ? s.won : ""}>
          <strong>Team {t.name}</strong>
          {v.missionWinner === t.name ? " · first" : v.missionSecond === t.name ? " · second" : ""}{" "}
          <span className="muted">{t.members.map((m) => m.name).join(", ")}</span>
        </li>
      ))}
    </ul>
  );
}

/** Flip Cup: the host marks first and second; the app hands out the Shields and the Dagger. */
function TeamResult({ v, run, busy }: Ctx) {
  const [first, setFirst] = useState(v.teams[0]?.name ?? "");
  const [second, setSecond] = useState(v.teams[1]?.name ?? "");
  const names = v.teams.map((t) => t.name);
  // A re-deal can change the names; fall back to the first two.
  useEffect(() => {
    if (!names.includes(first)) setFirst(names[0] ?? "");
    if (!names.includes(second)) setSecond(names[1] ?? "");
  }, [names.join("\n"), first, second]);
  return (
    <>
      <TeamList v={v} />
      {!v.missionWinner ? (
        <div className={s.sub}>
          <div className={s.row}>
            <label className={s.grow}>
              <span className="lbl">First place</span>
              <select name="first" className="field" value={first} onChange={(e) => setFirst(e.target.value)}>
                {names.map((n) => (
                  <option key={n} value={n}>
                    Team {n}
                  </option>
                ))}
              </select>
            </label>
            <label className={s.grow}>
              <span className="lbl">Second place</span>
              <select name="second" className="field" value={second} onChange={(e) => setSecond(e.target.value)}>
                {names.map((n) => (
                  <option key={n} value={n}>
                    Team {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button className="btn primary" disabled={busy || !first || !second || first === second} onClick={() => run({ type: "mission.rank", first, second })}>
            Mark first and second
          </button>
          <p className="muted">Every alive player on the first team gets a Shield. One player on the second team gets the Dagger. Only their phones say so.</p>
        </div>
      ) : (
        <p className={s.sub}>
          Team {v.missionWinner} won, Team {v.missionSecond} came second. Shields and the Dagger are out; see Shield and Dagger below.
        </p>
      )}
    </>
  );
}

function TriviaControls({ v, run, busy }: Ctx) {
  const t = v.trivia;
  if (!t || (t.status === "done" && t.awarded)) {
    return (
      <div className={s.sub}>
        {t?.awarded && <p>Trivia Sprint finished. Shields went to the top three and the Dagger to one player from fourth to tenth.</p>}
        {t?.awarded && <FinalBoard rows={t.scoreboard} />}
        {!t && (
          <button className="btn primary" disabled={busy} onClick={() => run({ type: "trivia.start" })}>
            Start the Trivia Sprint
          </button>
        )}
      </div>
    );
  }
  const q = t.question;
  return (
    <div className={s.sub}>
      <p className="lbl">
        Question {t.index + 1} of {t.total} · {t.status === "question" ? "open" : t.status === "results" ? "results on the TV" : "done"}
      </p>
      <p className={s.q}>{q.q}</p>
      <ol className={s.answers}>
        {q.answers.map((a, i) => (
          <li key={i} className={t.correct === i ? s.ok : ""}>
            {"ABCD"[i]}. {a} <span className="muted">· {t.counts[i]}</span>
          </li>
        ))}
      </ol>
      <p className="muted">
        {t.answered} answered.{t.status === "question" ? " The question closes on its own when time runs out." : ""}
      </p>
      {t.perQuestion.length > 0 && <p className="muted">Right so far: {t.perQuestion.map((x, i) => `Q${i + 1} ${x.right}`).join(" · ")}</p>}
      {t.status === "done" ? (
        <FinalBoard rows={t.scoreboard} />
      ) : (
        <ol className={s.scoreboard}>
          {t.scoreboard.slice(0, 5).map((r) => (
            <li key={r.id}>
              {r.name} <span className="muted">{r.score.toLocaleString()}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * Name That Tune: the app draws who's up and keeps score; the music is the host's own. Each song is
 * one tap, one of the names up or Nobody. The last song's tap awards; End awards early.
 */
function TuneControls({ v, run, busy }: Ctx) {
  const t = v.tune;
  if (!t) {
    return (
      <div className={s.sub}>
        <button className="btn primary" disabled={busy} onClick={() => run({ type: "tune.start" })}>
          Start Name That Tune
        </button>
        <p className="muted">Every alive guest goes four times, three at a time. Have the playlist open on your speaker before you start.</p>
        <PlaylistLink v={v} />
      </div>
    );
  }
  if (t.status === "done") {
    return (
      <div className={s.sub}>
        <p>
          Name That Tune finished. Shields went to {t.shields.length ? listNames(t.shields.map((x) => x.name)) : "nobody"}; the Dagger went to
          one more player.
        </p>
        <FinalBoard rows={t.rows} />
      </div>
    );
  }
  const double = t.cycle === t.cycles;
  const r = t.result;
  return (
    <div className={s.sub}>
      <PlaylistLink v={v} />
      {r ? (
        <>
          <p className="lbl">
            Song {r.song} of {t.total}
            {r.points ? ` · +${r.points}` : ""}
          </p>
          <p className={s.big}>{r.name ? `${r.name} got it.` : "Nobody got it."}</p>
          <button className="btn primary block" disabled={busy} onClick={() => run({ type: "tune.next" })}>
            {r.final ? "Show the final scores" : "Next song"}
          </button>
          <p className="muted">{r.final ? "That was the last song. This awards the Shields and the Dagger." : `Up next: ${t.cue}`}</p>
        </>
      ) : (
        <>
          <p className="lbl">
            Song {t.song} of {t.total} · Cycle {t.cycle} of {t.cycles}
            {double ? " · double points" : ""}
          </p>
          <p className={s.big}>{t.cue}</p>
          <p className="muted">Who got it?</p>
          <div className={s.choices} role="group" aria-label="Who got it">
            {t.up.map((p) => (
              <button key={p.id} className="btn primary" disabled={busy} onClick={() => run({ type: "tune.score", pid: p.id })}>
                {p.name}
              </button>
            ))}
            <button className="btn" disabled={busy} onClick={() => run({ type: "tune.score", pid: null })}>
              Nobody
            </button>
          </div>
        </>
      )}
      <div className={s.row}>
        <button className="btn" disabled={busy || !t.last} onClick={() => run({ type: "tune.undo" })}>
          Undo last song
        </button>
        {t.last && (
          <span className="muted">
            Song {t.last.song}: {t.last.name ?? "nobody"}
          </span>
        )}
      </div>
      <FinalBoard rows={t.rows} />
      <ConfirmButton label="End Name That Tune" confirm="Tap again to end it and award" busy={busy} onConfirm={() => run({ type: "tune.end" })} />
      <p className="muted">Ending early awards on what was scored. The songs left go unplayed.</p>
    </div>
  );
}

/** The Spotify playlist the host plays Name That Tune from. */
function PlaylistLink({ v }: { v: HostView }) {
  const url = v.tune?.playlist ?? v.settings.playlistUrl;
  if (!url) return null;
  return (
    <p>
      <a className="btn small" href={url} target="_blank" rel="noreferrer">
        Open the playlist on Spotify
      </a>
    </p>
  );
}

/** An irreversible control: one tap arms it, a second tap within five seconds runs it. */
function ConfirmButton({ label, confirm, busy, onConfirm }: { label: string; confirm: string; busy: boolean; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), UNDO_CONFIRM_MS);
    return () => clearTimeout(id);
  }, [armed]);
  return (
    <button
      className={`btn block ${armed ? "danger" : ""}`}
      disabled={busy}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? confirm : label}
    </button>
  );
}

/** Everyone who played, best first, in columns. */
function FinalBoard({ rows, unit = "" }: { rows: { id: string; name: string; score: number }[]; unit?: string }) {
  return (
    <ol className={s.finalBoard} aria-label="Final scores">
      {rows.map((r, i) => (
        <li key={r.id}>
          <span className="muted">{i + 1}</span> {r.name} <span className="muted">{r.score.toLocaleString()}{unit}</span>
        </li>
      ))}
    </ol>
  );
}

function TimerControls({ v, run, busy, presets }: Ctx & { presets: number[] }) {
  const tm = v.timer;
  return (
    <div className={s.sub}>
      <p className="lbl">TV timer</p>
      <div className={s.row}>
        {tm ? <Countdown timer={tm} className={s.clock} /> : <span className="muted">Not set</span>}
        {tm && (
          <button className="btn" disabled={busy || (!tm.running && tm.remainingMs === 0)} onClick={() => run({ type: "timer.toggle" })}>
            {tm.running ? "Pause" : "Start"}
          </button>
        )}
      </div>
      <div className={s.choices}>
        {presets.map((m) => (
          <button key={m} className="btn small" disabled={busy} onClick={() => run({ type: "timer.set", seconds: m * 60 })}>
            Reset to {m}:00
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------------- tokens ---------------- */

function Tokens({ v, run, busy }: Ctx) {
  const alive = alivePlayers(v);
  const [kind, setKind] = useState<"shield" | "dagger">("shield");
  const [pid, setPid] = useState("");
  const shieldHolders = v.tokens.shield;
  const daggerHolder = v.tokens.dagger;
  return (
    <section className={`${s.panel} ${s.oTokens}`}>
      <h2 className={s.h}>Shield and Dagger</h2>
      <p className="muted">
        Issued this round: {v.issued.shield} {v.issued.shield === 1 ? "Shield" : "Shields"} · Dagger {v.issued.dagger} of 1. Only the
        holder&apos;s phone shows it.
      </p>
      <ul className={s.holders}>
        {shieldHolders.map((id) => (
          <li key={`s${id}`}>
            <span>
              Shield: <strong>{nameOf(v, id)}</strong>
            </span>
            <button className="btn small ghost" disabled={busy} onClick={() => run({ type: "token.take", kind: "shield", pid: id })}>
              Take back
            </button>
          </li>
        ))}
        {daggerHolder && (
          <li>
            <span>
              Dagger: <strong>{nameOf(v, daggerHolder)}</strong>
            </span>
            <button className="btn small ghost" disabled={busy} onClick={() => run({ type: "token.take", kind: "dagger", pid: daggerHolder })}>
              Take back
            </button>
          </li>
        )}
        {!shieldHolders.length && !daggerHolder && <li className="muted">Nobody holds either.</li>}
      </ul>
      <div className={s.give}>
        <select
          name="token-kind"
          aria-label="Token"
          className="field"
          value={kind}
          onChange={(e) => setKind(e.target.value as "shield" | "dagger")}
        >
          <option value="shield">Shield</option>
          <option value="dagger">Dagger</option>
        </select>
        <select name="token-player" aria-label="Player" className="field" value={pid} onChange={(e) => setPid(e.target.value)}>
          <option value="">Choose a player</option>
          {alive.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button className="btn" disabled={busy || !pid} onClick={async () => (await run({ type: "token.give", kind, pid })) && setPid("")}>
          Give
        </button>
      </div>
    </section>
  );
}

/* ---------------- round table ---------------- */

function RoundTable({ v, run, busy }: Ctx) {
  const rt = v.rt;
  const waiting = rt.voters.filter((id) => !rt.voted.includes(id));
  const seats = (n: number) => (n === 1 ? "one seat" : `${n} seats`);
  return (
    <section className={s.panel}>
      <h2 className={s.h}>
        {v.inFireLoop ? "Fire of Truth: one more banishment" : `Round Table · one vote, ${rt.banishments} banished`}
      </h2>

      {rt.stage === "discuss" && <TimerControls v={v} run={run} busy={busy} presets={[v.settings.discussion, 5, 2]} />}

      {rt.stage === "voting" && (
        <>
          {rt.tie.length > 0 && (
            <p>
              Re-vote between {listNames(rt.tie.map((id) => nameOf(v, id)))} for {seats(rt.slots)}. They sit this one out.
            </p>
          )}
          <p className={s.big}>
            {rt.voted.length} of {rt.voters.length} voted
          </p>
          {waiting.length > 0 && <p className="muted">Waiting on {listNames(waiting.map((id) => nameOf(v, id)))}.</p>}
          {rt.voted.length === 0 && (
            <div className={s.sub}>
              <p className="muted">If nobody will vote, everyone abstains and lots are drawn among all the candidates.</p>
              <button className="btn danger" disabled={busy} onClick={() => run({ type: "rt.closeVoting", force: true })}>
                Close with no votes
              </button>
            </div>
          )}
        </>
      )}

      {rt.stage === "revealing" && (
        <>
          <ol className={s.votes}>
            {rt.shown.map((x, i) => (
              <li key={i}>
                {nameOf(v, x.voter)} → <strong>{nameOf(v, x.target)}</strong>
                {x.dagger ? " (x2, Dagger)" : ""}
              </li>
            ))}
          </ol>
          {rt.shown.length < rt.total && (
            <button className="btn" disabled={busy} onClick={() => run({ type: "rt.revealAll" })}>
              Reveal all {rt.total} at once
            </button>
          )}
        </>
      )}

      {(rt.stage === "banished" || rt.stage === "revealed") && rt.banished && <p className={s.big}>{rt.banished.name} is banished.</p>}
      {(rt.stage === "banished" || rt.stage === "revealed") && rt.queue.length > 0 && (
        <p className="muted">Next on the TV: {listNames(rt.queue.map((id) => nameOf(v, id)))}.</p>
      )}
      {(rt.stage === "banished" || rt.stage === "revealed") && rt.pending.length > 0 && (
        <p className="muted">
          Then {listNames(rt.pending.map((id) => nameOf(v, id)))} tied for {seats(rt.slots)}: a re-vote follows.
        </p>
      )}

      {rt.stage === "lots" && (
        <p>
          No vote can settle it. Draw lots for {seats(rt.slots)} between {listNames(rt.tie.map((id) => nameOf(v, id)))} with the button
          below. Phones show &ldquo;Eyes on the TV&rdquo;.
        </p>
      )}
    </section>
  );
}

/* ---------------- murder in plain sight ---------------- */

/** A side-mission round, breakfast until voting opens: the Traitor's card word for word, who has it, and what the host does now. */
function PlainSight({ v, run, busy }: Ctx) {
  const [victim, setVictim] = useState("");
  const atTable = v.step === "roundtable" && v.rt.stage === "discuss";
  return (
    <section className={s.panel}>
      <h2 className={s.h}>Murder in Plain Sight (the Traitors see this)</h2>
      <p className="eyebrow">
        {v.sticker.name} · {v.sticker.assignee?.name} has it
      </p>
      <p className={s.sideCard}>{v.sticker.text}</p>
      <p className={s.big}>{v.sticker.step}</p>
      {atTable && (
        <div className={s.pick}>
          <select
            id="sticker"
            name="sticker"
            aria-label="Who was murdered in plain sight"
            className="field"
            value={victim}
            onChange={(e) => setVictim(e.target.value)}
          >
            <option value="">Choose the victim</option>
            {alivePlayers(v).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button className="btn danger" disabled={busy || !victim} onClick={() => run({ type: "sticker.murder", pid: victim })}>
            Plain sight murder
          </button>
        </div>
      )}
    </section>
  );
}

/* ---------------- night, breakfast, fire, over ---------------- */

function Night({ v, run, busy }: Ctx) {
  const done = new Set(v.night?.done ?? []);
  const alive = alivePlayers(v);
  const waiting = alive.filter((p) => !done.has(p.id));
  return (
    <section className={s.panel}>
      <h2 className={s.h}>Night</h2>
      <p className={s.big}>
        {done.size} of {alive.length} locked in
      </p>
      <ul className={s.lockins}>
        {alive.map((p) => (
          <li key={p.id} className={done.has(p.id) ? s.ok : "muted"}>
            {done.has(p.id) ? "✓ " : "· "}
            {p.name}
          </li>
        ))}
      </ul>
      {waiting.length > 0 && (
        <button className="btn danger" disabled={busy} onClick={() => run({ type: "night.seal", force: true })}>
          Seal anyway ({waiting.length} still choosing)
        </button>
      )}
    </section>
  );
}

function Breakfast({ v }: { v: HostView }) {
  const r = v.breakfast?.result;
  return (
    <section className={s.panel}>
      <h2 className={s.h}>Breakfast</h2>
      {!r ? (
        <p>Gather everyone at the TV, then reveal.</p>
      ) : (
        <p className={s.big}>
          {r.murdered.length ? `Murdered: ${listNames(r.murdered.map((id) => nameOf(v, id)))}.` : "Nobody was murdered."}
          {r.shieldHeld ? " A Shield held." : ""}
        </p>
      )}
      {r && v.breakfast && !v.breakfast.done && (
        <p className="muted">
          {v.breakfast.revealed} of {v.breakfast.total} murders on the TV.
        </p>
      )}
    </section>
  );
}

function Fire({ v, run, busy }: Ctx) {
  const voted = new Set(v.fire?.voted ?? []);
  const waiting = alivePlayers(v).filter((p) => !voted.has(p.id));
  return (
    <section className={s.panel}>
      <h2 className={s.h}>Fire of Truth</h2>
      <p className={s.big}>
        {voted.size} of {v.fire?.total ?? 0} voted
      </p>
      {waiting.length > 0 && (
        <div className={s.sub}>
          <p className="muted">Waiting on {listNames(waiting.map((p) => p.name))}.</p>
          <p className="lbl">Read the verdict anyway, counting the {waiting.length} who didn&apos;t vote as:</p>
          <div className={s.choices}>
            <button className="btn danger" disabled={busy} onClick={() => run({ type: "fire.verdict", force: true, absentCountAs: "end" })}>
              End the game
            </button>
            <button className="btn danger" disabled={busy} onClick={() => run({ type: "fire.verdict", force: true, absentCountAs: "banish" })}>
              Banish again
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function Over({ v }: { v: HostView }) {
  const all = v.allegiance ?? [];
  const order: ("traitor" | "faithful")[] = v.winner === "traitors" ? ["traitor", "faithful"] : ["faithful", "traitor"];
  return (
    <section className={s.panel}>
      <h2 className={s.h}>{v.winner === "traitors" ? "The Traitors won" : "The Faithful won"}</h2>
      {order.map((role) => {
        // Still standing first, then the rest by when they went out, latest first.
        const group = all
          .filter((p) => p.role === role)
          .sort((a, b) => Number(b.status === "alive") - Number(a.status === "alive") || (b.out?.r ?? 0) - (a.out?.r ?? 0));
        return (
          <div key={role} className={s.sub}>
            <h3 className={s.allegianceH}>{role === "traitor" ? "Traitors" : "Faithful"}</h3>
            <ul className={s.overList}>
              {group.map((p) => (
                <li key={p.id} className={p.status === "alive" ? s.standing : s.fallen}>
                  <span>{p.name}</span>
                  <span className={p.status === "alive" ? s.standingTag : "muted"}>
                    {p.status === "alive" ? "Still standing" : `${p.status === "banished" ? "Banished" : "Murdered"} R${p.out?.r ?? "?"}`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <p className="muted">The full reveal is on the TV.</p>
    </section>
  );
}

/* ---------------- safety ---------------- */

function Safety({ v, run, busy, refresh }: { v: HostView; run: Run; busy: boolean; refresh: () => void }) {
  const [confirm, setConfirm] = useState("");
  const [close, setClose] = useState("");
  const [rematch, setRematch] = useState(false);
  const [out, setOut] = useState("");
  const names = useMemo(() => v.players.map((p) => p.name), [v]);
  return (
    <details className={`${s.panel} ${s.safety}`}>
      <summary className={s.summary}>Safety</summary>
      <div className={s.sub}>
        <p className="lbl">Sign a guest out and remove them</p>
        <p className="muted">
          {v.phase === "lobby"
            ? "Takes them off the guest list and signs out their phone. You can bring them back from the Codes list until you deal."
            : "They leave the game for good: off every roster, out of every vote, and their code stops working. This can't be undone. If someone else has only seen their code, use New code in the guest codes list instead."}
        </p>
        <div className={s.pick}>
          <select name="sign-out" aria-label="Guest to sign out" className="field" value={out} onChange={(e) => setOut(e.target.value)}>
            <option value="">Choose a guest</option>
            {v.players.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            className="btn danger"
            disabled={busy || !out}
            onClick={async () => (await run({ type: "player.signOut", pid: out }, { ok: "Signed out and removed." })) && setOut("")}
          >
            Sign out and remove
          </button>
        </div>
      </div>
      {v.phase !== "lobby" && (
        <div className={s.sub}>
          <p className="lbl">Second game</p>
          <p className="muted">Same guests, codes, and settings, new roles. Nobody signs in again. Change missions or trivia in Setup once the lobby opens.</p>
          {rematch ? (
            <div className={s.row}>
              <button className="btn danger" disabled={busy} onClick={async () => (await run({ type: "game.rematch" })) && setRematch(false)}>
                Yes, start the second game
              </button>
              <button className="btn ghost" onClick={() => setRematch(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button className="btn" onClick={() => setRematch(true)}>
              Start a second game
            </button>
          )}
        </div>
      )}
      <div className={s.sub}>
        <p className="lbl">Start over</p>
        <p className="muted">
          {v.settings.selfJoin
            ? "Throws this game away and empties the list. Your links stay the same; every guest scans the TV and signs up again. Type START OVER to confirm."
            : "Throws this game away and makes new codes for the same names. Your links stay the same; every guest needs a new text. Type START OVER to confirm."}
        </p>
        <div className={s.row}>
          <input
            className={`field ${s.grow}`}
            name="confirm"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="START OVER"
            autoComplete="off"
          />
          <button
            className="btn danger"
            disabled={busy || confirm.trim().toUpperCase() !== "START OVER"}
            onClick={async () => (await run({ type: "game.new", names: v.settings.selfJoin ? [] : names }, { ok: "New game created." })) && setConfirm("")}
          >
            Start over
          </button>
        </div>
      </div>
      <div className={s.sub}>
        <p className="lbl">Close this game</p>
        <p className="muted">
          Deletes everything: codes, links, and the address. Every phone and the TV are signed out. Games also close on their own a week after your last
          action. Type CLOSE to confirm.
        </p>
        <div className={s.row}>
          <input className={`field ${s.grow}`} name="close" value={close} onChange={(e) => setClose(e.target.value)} placeholder="CLOSE" autoComplete="off" />
          <button className="btn danger" disabled={busy || close.trim().toUpperCase() !== "CLOSE"} onClick={() => run({ type: "game.end" })}>
            Close the game
          </button>
        </div>
      </div>
      <div className={s.sub}>
        <button
          className="btn ghost"
          onClick={async () => {
            await post("/api/host/logout", {});
            refresh();
          }}
        >
          Sign out of this device
        </button>
      </div>
    </details>
  );
}
