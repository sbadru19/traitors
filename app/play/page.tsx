"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { post, STEP_NAMES, usePoll } from "@/lib/client";
import type { PlayerView } from "@/lib/views";
import { useToast } from "../Toast";
import { Seal } from "./Seal";
import { FireTask, GhostTask, NightTask, OfferTask, OverTask, RoleTask, TriviaTask, TuneTask, VoteTask, WaitTask, type Ctx } from "./tasks";
import s from "./play.module.css";

type Resp = { v: string; view: PlayerView };

function stageLabel(v: PlayerView) {
  if (v.phase === "lobby") return "Lobby";
  if (v.phase === "reveal") return "Roles dealt";
  if (v.phase === "welcome") return "Welcome";
  if (v.phase === "over") return "Game over";
  const step = v.inFireLoop && v.step === "roundtable" ? "Fire of Truth" : (STEP_NAMES[v.step] ?? v.step);
  return `Round ${v.round} · ${step}`;
}

function statusLine(v: PlayerView) {
  if (v.phase === "lobby") return "Waiting for the host to deal the roles.";
  if (v.phase === "over") return "Thanks for playing.";
  if (v.phase === "welcome") return "Eyes on the TV.";
  if (v.me.status !== "alive") return "You're a ghost. Watch, referee, and guess.";
  switch (v.task.kind) {
    case "role":
      return v.seen ? "Waiting for the host to begin." : "Hold the seal to see your role.";
    case "night":
      return v.task.mine ? "Locked in. You can change it until the night is sealed." : "Night has fallen. Make your choice.";
    case "vote":
      return v.task.mine ? "Vote cast. Change it until voting closes." : "Voting is open.";
    case "fire":
      return v.task.mine ? "Vote cast." : "Vote at the Fire of Truth.";
    case "trivia":
      return v.task.status === "question" ? "Answer fast." : "Eyes on the TV for the scoreboard.";
    case "tune":
      return v.task.status !== "running" ? "Eyes on the TV for the board." : v.task.up ? "You're up. Listen." : "Eyes on the TV.";
    case "offer":
      return "Open your letter.";
    default:
      return "Eyes on the host.";
  }
}

export default function Play() {
  const router = useRouter();
  const { data, status, refresh, signedOutMessage } = usePoll<Resp>("/api/me", 3000);
  const { show: toast, node: toastNode } = useToast();

  useEffect(() => {
    // Signed out by the host: the landing page says so.
    if (status === "signed-out") router.replace(signedOutMessage ? "/?out=1" : "/");
  }, [status, router, signedOutMessage]);

  const act = useCallback<Ctx["act"]>(
    async (body) => {
      const r = await post("/api/me/action", body);
      if (r.status === 401) {
        // The host signed this phone out or issued a new code: the next poll sends it to the landing page.
        refresh();
        return false;
      }
      if (!r.ok) {
        toast(r.error ?? "That didn't go through.");
        return false;
      }
      refresh();
      return true;
    },
    [refresh, toast],
  );

  if (!data) {
    return (
      <main className={s.loading}>
        <div className="candle" aria-hidden />
        <p className="muted">{status === "offline" ? "Can't reach the castle. Retrying…" : "Opening the doors…"}</p>
      </main>
    );
  }

  const v = data.view;
  const ghost = v.me.status !== "alive" && v.phase === "play";
  const ctx: Ctx = { view: v, act };
  const t = v.task;

  return (
    <main className={`${s.page} ${ghost ? s.ghost : ""}`}>
      <header className={s.header}>
        <div className={s.headTop}>
          <div className={s.who}>
            <p className={s.name}>{v.me.name}</p>
            <div className={s.stageRow}>
              <p className={s.stage}>{stageLabel(v)}</p>
              {v.me.shield && <span className={`${s.badge} ${s.shield}`}>Shield</span>}
              {v.me.dagger && <span className={`${s.badge} ${s.dagger}`}>Dagger</span>}
            </div>
          </div>
          {v.phase !== "lobby" && t.kind !== "role" && <Seal view={v} markSeen={() => act({ type: "seen" })} />}
        </div>
        <p className={s.status} role="status">
          {status === "offline" ? "Reconnecting…" : statusLine(v)}
        </p>
      </header>

      <div className={s.body}>
        {v.sideMission && (
          <section className={`${s.card} ${s.side}`}>
            <p className="eyebrow">Side mission · Traitors only</p>
            <p className={v.sideMission.mine ? undefined : s.msg}>{v.sideMission.text}</p>
          </section>
        )}

        {v.phase === "play" && v.me.status === "alive" && (v.me.shield || v.me.dagger) && (
          <section className={`${s.card} ${s.quiet}`} aria-label="Your rewards">
            <p className="eyebrow">Yours, and only yours</p>
            {v.me.shield && (
              <p className={s.msg}>
                <strong>You hold a Shield.</strong> If you&apos;re chosen tonight, you survive. It lasts until breakfast. Keep it to yourself.
              </p>
            )}
            {v.me.dagger && (
              <p className={s.msg}>
                <strong>You hold the Dagger.</strong> Your vote counts twice at the next Round Table. The room finds out when it&apos;s
                revealed.
              </p>
            )}
          </section>
        )}

        {t.kind === "wait" && <WaitTask task={t} view={v} />}
        {t.kind === "role" && <RoleTask {...ctx} />}
        {t.kind === "night" && <NightTask key={`n${v.round}`} task={t} {...ctx} />}
        {t.kind === "offer" && <OfferTask {...ctx} />}
        {t.kind === "vote" && <VoteTask key={t.candidates.map((c) => c.id).join()} task={t} {...ctx} />}
        {t.kind === "fire" && <FireTask task={t} {...ctx} />}
        {t.kind === "ghost" && <GhostTask task={t} {...ctx} />}
        {t.kind === "trivia" && <TriviaTask key={t.question.id} task={t} {...ctx} />}
        {t.kind === "tune" && <TuneTask task={t} {...ctx} />}
        {t.kind === "over" && <OverTask view={v} />}

        {v.myTeam && (
          <section className={`${s.card} ${s.quiet}`}>
            <p className="eyebrow">Your team</p>
            <h2 className={s.h}>Team {v.myTeam.name}</h2>
            <p className={s.msg}>You&apos;re with {v.myTeam.members.filter((n) => n !== v.me.name).join(", ") || "nobody else"}.</p>
          </section>
        )}

        {v.notes && <Notes lines={v.notes.lines} act={act} />}

        <LogOut />
      </div>
      {toastNode}
    </main>
  );
}

/**
 * Logs this phone out without leaving the game: the guest stays on every roster and signs back in
 * with the same code or link. Two taps, so a stray thumb can't do it.
 */
function LogOut() {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    await post("/api/logout", {});
    router.replace("/");
  };
  return (
    <section className={s.logout} aria-label="Log out">
      {asking ? (
        <>
          <p className={s.msg}>Log out of this phone? You stay in the game. Sign back in with your code or your link.</p>
          <div className={s.logoutRow}>
            <button className="btn small" disabled={busy} onClick={go}>
              {busy ? "Logging out…" : "Yes, log out"}
            </button>
            <button className="btn small ghost" disabled={busy} onClick={() => setAsking(false)}>
              Stay
            </button>
          </div>
        </>
      ) : (
        <button className={s.logoutLink} onClick={() => setAsking(true)}>
          Log out
        </button>
      )}
    </section>
  );
}

/**
 * Every alive phone shows this panel, identical in label, copy and styling. For a Traitor the
 * server fills it with the Traitors' thread; for anyone else it's a private notepad. The phone
 * sends the same action either way and can't tell which it has.
 */
function Notes({ lines, act }: { lines: NonNullable<PlayerView["notes"]>["lines"]; act: Ctx["act"] }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  return (
    <section className={`${s.card} ${s.quiet}`} aria-label="Notes">
      <p className="eyebrow">Notes</p>
      <ol ref={list} className={s.notesList}>
        {lines.length === 0 && <li className="muted">Nothing yet.</li>}
        {lines.map((m, i) => (
          <li key={`${m.ts}-${i}`} className={m.mine ? s.notesMine : ""}>
            <span className={s.notesFrom}>{m.mine ? "You" : m.from}</span>
            {m.text}
          </li>
        ))}
      </ol>
      <form
        className={s.notesForm}
        onSubmit={async (e) => {
          e.preventDefault();
          const msg = text.trim();
          if (!msg || busy) return;
          setBusy(true);
          const ok = await act({ type: "note", text: msg });
          setBusy(false);
          if (ok) setText("");
        }}
      >
        <input
          className="field"
          name="note"
          value={text}
          maxLength={280}
          placeholder="Keep track of who's acting strange"
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          aria-label="Note"
        />
        <button className="btn primary" disabled={busy || !text.trim()}>
          Save
        </button>
      </form>
    </section>
  );
}
