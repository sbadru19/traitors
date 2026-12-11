"use client";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { LINES, WELCOME_FIRE, welcomeTitle } from "@/lib/content";
import { relayFor } from "@/lib/packs";
import { listNames, usePoll, useServerNow } from "@/lib/client";
import type { TvView } from "@/lib/views";
import { useParams } from "next/navigation";
import { Atmosphere, type Weather } from "./Atmosphere";
import { burst, rectOf, stillness } from "./atmo";
import { Candle, Candles, LockCandles, Medallion, SealCrack, SealWhole, ShieldMark, Turret, TvClock } from "./decor";
import s from "./tv.module.css";

type Resp = { v: string; view?: TvView; none?: boolean };
type P = TvView["players"][number];

const nameOf = (v: TvView, id: string) => v.players.find((p) => p.id === id)?.name ?? "";

/** The line the host reads aloud, per stage. */
function narration(v: TvView): string {
  const banished = v.rt.banished;
  switch (v.stage) {
    case "lobby":
      if (v.signups === "open") return "Scan the code, type your first name on your phone, and take your seat.";
      if (v.signups === "closed") return "Everyone who's playing is in. Keep your phone close.";
      return "Find your name on the screen, enter your code on your phone, and take your seat.";
    case "reveal":
      return LINES.welcome();
    case "welcome":
      return "Faithful, find the Traitors. Traitors, don't get found.";
    case "trivia":
      return "Answer on your phone. Right and fast scores more.";
    case "charades":
      return charadesLine(v);
    case "tune":
      if (v.tune?.result) return v.tune.result.final ? "That was the last song." : "Next names up when the host plays on.";
      return "First of the names up to shout the song scores. A wrong guess sits out the rest of it.";
    case "mission":
      // Name That Tune's rules are already on the stage; the footer doesn't read them twice.
      if (v.mission?.id === "tune") return v.tune ? "The rewards have gone out. Only the phones know who." : "Ears up when the host says go.";
      return v.mission ? v.mission.how : "A mission awaits. Shields are on the line.";
    case "roundtable.discuss":
      return v.inFireLoop ? "Once more around the table. Who is still hiding?" : "Accuse, defend, and listen. Voting opens on your phones.";
    case "roundtable.voting":
      return v.rt.tie.length
        ? "A tie. The tied players sit out; everyone else chooses between them."
        : "Vote on your phone. Nobody sees your vote until it's revealed.";
    case "roundtable.revealing":
      return "Stand and say who you voted for, and why.";
    case "roundtable.lots":
      return "No vote can settle this. The host draws lots.";
    case "roundtable.banished":
      return banished ? LINES.banish(banished.name) : "";
    case "roundtable.revealed":
      return banished ? (banished.role === "traitor" ? LINES.wasTraitor(banished.name) : LINES.wasFaithful(banished.name)) : "";
    case "night":
      return LINES.night();
    case "breakfast": {
      const r = v.breakfast?.result;
      if (!r) return "Good morning. Take your seats for breakfast.";
      if (r.murdered.length)
        return LINES.murder(listNames(r.murdered.map((id) => nameOf(v, id))), r.murdered.length > 1) + (r.shieldHeld ? " A Shield held." : "");
      return r.shieldHeld ? LINES.saved() : r.recruit ? LINES.recruit() : LINES.quiet();
    }
    case "fire":
      return LINES.fire();
    case "over": {
      const traitors = v.players.filter((p) => p.role === "traitor" && p.status === "alive").map((p) => p.name);
      return v.winner === "faithful" ? LINES.winF() : LINES.winT(listNames(traitors));
    }
    default:
      return "";
  }
}

function stageTitle(v: TvView) {
  // The lobby and the welcome briefing both carry a large "Welcome to" heading, so the bar stays empty.
  if (v.phase === "lobby" || v.phase === "welcome") return "";
  if (v.phase === "reveal") return "Roles";
  if (v.phase === "over") return "Game over";
  if (v.stage.startsWith("roundtable")) return v.inFireLoop ? "Fire of Truth" : "Round Table";
  return { breakfast: "Breakfast", mission: "Mission", trivia: "Mission", charades: "Mission", tune: "Mission", night: "Night", fire: "Fire of Truth" }[v.stage] ?? "";
}

/** Four candles burn at the gatherings (lobby, Round Table, the end), two through the day, none at night or once the fire is lit. */
function candlesLit(v: TvView): 0 | 2 | 4 {
  if (v.stage === "night" || v.stage === "fire") return 0;
  if (v.stage === "roundtable.revealing") return 2;
  if (v.phase !== "play" || v.stage.startsWith("roundtable")) return 4;
  return 2;
}

function weatherOf(v: TvView): Weather {
  if (v.stage === "roundtable.revealing") return "chalk";
  return v.stage === "fire" ? "fire" : v.stage === "night" ? "night" : v.stage === "breakfast" ? "dawn" : "ambient";
}

export default function Tv() {
  const { game: slug } = useParams<{ game: string }>();
  const { data, status } = usePoll<Resp>(`/api/tv/state?g=${encodeURIComponent(slug)}`, 2000);
  if (!data)
    return (
      <main className={s.loading}>
        <div className="candle" aria-hidden />
      </main>
    );
  if (!data.view) {
    return (
      <main className={s.tv}>
        <Candles lit={2} />
        <Atmosphere weather="ambient" className={s.atmo} />
        <section className={`${s.stage} ${s.main} ${s.emptyStage}`}>
          <h1 className={s.mega}>Traitors</h1>
          <p className={s.sub}>The host is setting the table.</p>
        </section>
        <span className={s.grain} aria-hidden />
      </main>
    );
  }
  const v = data.view;
  // During discussion and voting the players sit around the table instead of in the side roster.
  const atTable = v.stage === "roundtable.discuss" || v.stage === "roundtable.voting";
  // Charades has its own scoreboard beside the title; a roster there would be a second moment.
  // Once teams are dealt the teams list every player, so the roster gives its width to them. Name That Tune's board lists everyone too.
  const showRoster =
    v.phase === "play" && (v.step === "mission" || v.step === "roundtable") && !atTable && v.stage !== "charades" && !(v.stage === "mission" && v.teams.length > 0) && !v.tune;
  const mood = v.stage === "night" ? s.night : v.stage === "breakfast" ? s.dawn : v.stage === "fire" ? s.fire : "";
  // The allegiance, once read: the screen floods from the centre and, for a Traitor, the candles gutter.
  const verdict = v.stage === "roundtable.revealed" ? (v.rt.banished?.role ?? null) : null;
  return (
    <main className={`${s.tv} ${mood}`}>
      <Candles lit={candlesLit(v)} gutter={verdict === "traitor"} />
      {verdict && (
        <div
          className={`${s.flood} ${verdict === "traitor" ? s.floodTraitor : s.floodFaithful}`}
          // Centred on the stage, which sits left of the roster when the roster shows.
          style={{ "--fx": showRoster ? "38.5%" : "50%" } as React.CSSProperties}
          aria-hidden
        />
      )}
      {v.stage === "night" && <Turret />}
      {/* While the slates turn, the canvas sits above them so their chalk dust shows. */}
      <Atmosphere weather={weatherOf(v)} className={`${s.atmo} ${v.stage === "roundtable.revealing" ? s.atmoTop : ""}`} />
      <header className={s.bar}>
        <span className={s.barStage}>
          {v.phase === "play" ? `Round ${v.round} · ` : ""}
          {stageTitle(v)}
        </span>
        {status === "offline" && <span className={s.offline}>Reconnecting…</span>}
      </header>

      <div className={`${s.main} ${showRoster ? s.withRoster : ""}`}>
        <section className={s.stage} key={v.stage}>
          <Stage v={v} />
        </section>
        {showRoster && <Roster players={v.players} />}
      </div>

      <footer className={s.narrator} data-hearth>
        <p>{narration(v)}</p>
      </footer>
      <span className={s.grain} aria-hidden />
    </main>
  );
}

function Stage({ v }: { v: TvView }) {
  switch (v.stage) {
    case "lobby":
      return <Lobby v={v} />;
    case "reveal": {
      const seen = v.players.filter((p) => p.seen).length;
      return (
        <>
          <SealWhole className={s.revealSeal} />
          <p className={s.eyebrow}>The roles are dealt</p>
          <h1 className={s.big}>Check your phone. Hold the seal.</h1>
          <p className={s.count}>
            <Tally n={seen} /> of {v.players.length} have looked
          </p>
        </>
      );
    }
    case "welcome":
      return <Welcome v={v} />;
    case "trivia":
      return <Trivia v={v} />;
    case "mission":
      return <Mission v={v} />;
    case "charades":
      return <Charades v={v} />;
    case "tune":
      return <Tune v={v} />;
    case "roundtable.discuss":
      return (
        <RoundTable players={v.players}>
          <Discuss v={v} />
        </RoundTable>
      );
    case "roundtable.voting":
      return (
        <RoundTable players={v.players} gauge={{ n: v.rt.votedCount, of: v.rt.voterCount }}>
          <p className={s.eyebrow}>{v.rt.tie.length ? "Re-vote" : v.rt.slots === 1 ? "One will be banished" : `${v.rt.slots} will be banished`}</p>
          <h1 className={s.big}>Vote on your phone</h1>
          {v.rt.tie.length > 0 && <p className={s.sub}>Choose between {listNames(v.rt.tie.map((id) => nameOf(v, id)))}</p>}
          <p className={s.count}>
            <Tally n={v.rt.votedCount} /> of {v.rt.voterCount} have voted
          </p>
        </RoundTable>
      );
    case "roundtable.revealing":
      return <Reveal v={v} />;
    case "roundtable.lots":
      return (
        <>
          <p className={s.eyebrow}>{v.rt.tie.length === v.players.filter((p) => p.status === "alive").length ? "Nobody can break the tie" : "Tied again"}</p>
          <h1 className={s.big}>Drawn by lot</h1>
          <p className={s.sub}>
            {v.rt.slots === 1 ? "One" : v.rt.slots} of {listNames(v.rt.tie.map((id) => nameOf(v, id)))}
          </p>
        </>
      );
    case "roundtable.banished":
    case "roundtable.revealed":
      return <Banished v={v} />;
    case "night":
      return (
        <>
          <Candle height={8} phase={0.6} className={s.nightCandle} />
          <h1 className={s.big}>Heads down. Phones up.</h1>
          {v.night && (
            <>
              <p className={s.count}>
                <Tally n={v.night.done} /> of {v.night.total} locked in
              </p>
              <LockCandles done={v.night.done} total={v.night.total} />
            </>
          )}
        </>
      );
    case "breakfast":
      return <Breakfast v={v} />;
    case "fire":
      return (
        <>
          <p className={s.eyebrow}>The Fire of Truth</p>
          <h1 className={s.big}>Vote on your phone</h1>
          <p className={s.sub}>End the game, or banish again?</p>
          {v.fire && (
            <p className={s.count}>
              <Tally n={v.fire.voted} /> of {v.fire.total} have voted
            </p>
          )}
        </>
      );
    case "over":
      return <Over v={v} />;
    default:
      return null;
  }
}

/* ---------------- lobby ---------------- */

function Lobby({ v }: { v: TvView }) {
  const [qr, setQr] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = `${window.location.origin}/${v.id}`;
    setUrl(u.replace(/^https?:\/\//, ""));
    QRCode.toDataURL(u, { margin: 1, width: 480, color: { dark: "#15110c", light: "#eee2c8" } }).then(setQr, () => setQr(null));
  }, [v.id]);
  const joined = v.players.filter((p) => p.joined);
  return (
    <div className={s.lobby}>
      <div className={s.lobbyLeft}>
        <h1 className={s.mega}>
          <span className={s.megaLead}>Welcome to</span> Traitors
        </h1>
        <div className={s.qrRow}>
          {qr && <img src={qr} alt="QR code to join the game" className={s.qr} />}
          <div>
            <p className={s.sub}>
              {v.signups === "open" ? "Want to play? Scan this, or go to" : v.signups === "closed" ? "Sign-ups are closed." : "Find your name and code, then go to"}
            </p>
          </div>
        </div>
        <p className={s.link}>{url}</p>
        <p className={s.count}>
          {v.signups === "open" ? (
            <>
              <Tally n={v.players.length} /> in so far
            </>
          ) : (
            <>
              <Tally n={joined.length} /> of {v.players.length} in
            </>
          )}
        </p>
      </div>
      <ul className={s.nameGrid} aria-label="Guests and their codes">
        {(v.roll ?? joined.map((p) => ({ id: p.id, name: p.name, code: null as string | null, joined: true }))).map((p) => (
          <li key={p.id} className={`${s.nameCard} ${p.joined ? s.nameIn : s.nameOut}`}>
            <span>{p.name}</span>
            {p.joined ? <span className={s.nameTick} aria-label="in">✓</span> : <span className={s.nameCode}>{p.code}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- welcome ---------------- */

/** How one day runs, then the ending. Built from the settings so a changed count reads true. */
function Welcome({ v }: { v: TvView }) {
  const { banishments, murders, rounds, endgameAt } = v.settings;
  const day: { word: string; times?: number }[] = [
    { word: "Mission" },
    { word: "Round Table" },
    { word: "Vote" },
    { word: "Banishment", times: banishments },
    { word: "Murder", times: murders },
    { word: "Breakfast" },
  ];
  return (
    <div className={s.welcome}>
      <h1 className={s.welcomeTitle}>{welcomeTitle(v.settings.title)}</h1>
      <div className={s.day}>
        <p className={s.eyebrow}>Every round</p>
        <ol className={s.dayRow}>
          {day.map((n, i) => (
            <li key={n.word} className={s.dayNode} style={{ "--i": i } as React.CSSProperties}>
              <span className={s.dayWord}>{n.word}</span>
              {n.times !== undefined && n.times > 1 && <span className={s.dayTimes}>×{n.times}</span>}
            </li>
          ))}
        </ol>
        <div className={s.loop}>
          <span className={s.loopLine} aria-hidden />
          <span className={s.loopLabel}>Repeat for {rounds} rounds</span>
          <span className={`${s.loopLine} ${s.loopEnd}`} aria-hidden />
        </div>
      </div>
      <div className={s.fireNode}>
        <p className={s.eyebrow}>
          After round {rounds}, or once {endgameAt} are left
        </p>
        <p className={s.fireWord}>Fire of Truth</p>
        <p className={s.fireGloss}>{WELCOME_FIRE}</p>
      </div>
    </div>
  );
}

/* ---------------- missions ---------------- */

function Mission({ v }: { v: TvView }) {
  const m = v.mission;
  const t = v.trivia;
  if (t && t.status === "done") {
    return (
      <>
        <p className={s.eyebrow}>Trivia Sprint · final scores</p>
        <FinalScores rows={t.scoreboard} />
      </>
    );
  }
  if (v.tune) return <Tune v={v} />;
  if (m && m.id === "tune") {
    return (
      <div className={s.charRules}>
        <p className={s.eyebrow}>Mission · the rules</p>
        <h1 className={s.big}>{m.name}</h1>
        <ol className={s.rules}>
          {m.how.split(/(?<=\.)\s+/).map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>
        <p className={s.reward}>{m.reward}</p>
        {v.timer && <TvClock timer={v.timer} className={s.timer} />}
      </div>
    );
  }
  return (
    <div className={`${s.stage} ${v.teams.length ? s.compact : ""}`}>
      <p className={s.eyebrow}>{m ? "Mission" : `Round ${v.round}`}</p>
      <h1 className={s.big}>{m ? m.name : "Mission time"}</h1>
      {/* With teams dealt this column sits left of them; without, it is just more of the centred stack. */}
      <div className={s.missionInfo}>
        {m && <p className={s.reward}>{m.reward}</p>}
        {v.timer && <TvClock timer={v.timer} className={s.timer} />}
        {v.missionWinner && <p className={s.winner}>Team {v.missionWinner} wins the mission</p>}
        {v.missionSecond && <p className={s.sub}>Team {v.missionSecond} comes second</p>}
        {v.teams.length > 0 && !v.missionWinner && <p className={s.sub}>Find your team and sit together.</p>}
      </div>
      {v.teams.length > 0 && (
        <div className={s.teams}>
          {v.teams.map((team) => (
            <div key={team.name} className={`${s.team} ${v.missionWinner === team.name ? s.teamWon : ""}`}>
              <p className={s.teamName}>Team {team.name}</p>
              <ul>
                {team.members.map((p) => (
                  <li key={p.id}>{p.name}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- name that tune ---------------- */

/**
 * The names up for this song, big, and where the night is: song and cycle, then the top scores. When
 * it's over, the final board. Never who holds a Shield or the Dagger.
 */
function Tune({ v }: { v: TvView }) {
  const t = v.tune!;
  if (t.status === "done") {
    return (
      <>
        <p className={s.eyebrow}>Name That Tune · final scores</p>
        <FinalScores rows={t.rows} />
      </>
    );
  }
  const top = t.rows.filter((r) => r.score > 0).slice(0, 5);
  const r = t.result;
  if (r) {
    // Who got it, held on screen until the host taps Next song.
    return (
      <div className={s.tune}>
        <p className={s.eyebrow}>Mission · Name That Tune</p>
        <p key={`got-${r.song}`} className={`${s.tuneGot} ${r.name ? "" : s.tuneGotNobody} ${s.charLand}`} role="status">
          {r.name ? `${r.name} got it` : "Nobody got it"}
        </p>
        <p className={s.tuneCount}>
          Song {r.song} of {t.total}
          {r.points ? ` · +${r.points}` : ""}
        </p>
        {top.length > 0 && <Scoreboard rows={top} limit={5} compact />}
      </div>
    );
  }
  return (
    <div className={s.tune}>
      <p className={s.eyebrow}>Mission · Name That Tune</p>
      <ul key={t.song} className={`${s.tuneUp} ${s.charLand}`} aria-label="Up now">
        {t.up.map((p) => (
          <li key={p.id}>{p.name}</li>
        ))}
      </ul>
      <p className={s.tuneCount}>
        Song {t.song} of {t.total} · Cycle {t.cycle} of {t.cycles}
        {t.cycle === t.cycles ? " · double points" : ""}
      </p>
      {top.length > 0 && <Scoreboard rows={top} limit={5} compact />}
    </div>
  );
}

/* ---------------- charades ---------------- */

type C = NonNullable<TvView["charades"]>;
const activeTeam = (c: C) => c.order[c.turnIndex] ?? "";
/** The team that plays after this one, or null when every team in this round of turns has played. */
const nextTeam = (c: C) => (c.status === "between" ? (c.order[c.turnIndex + 1] ?? null) : c.status === "tiebreak" || c.status === "rules" ? (c.order[0] ?? null) : null);

function charadesLine(v: TvView): string {
  const c = v.charades;
  if (!c) return "";
  const relay = relayFor(c.mission);
  switch (c.status) {
    case "rules":
      return "Each team, choose your guesser. Guesser, back to the TV.";
    case "ready":
      return `Guesser, back to the TV. The ${relay.unit} comes up when the clock starts.`;
    case "turn":
      return relay.id === "headsup" ? "Describe it. Never say the word or any part of it." : "Act it out. No words, no letters, no mouthing.";
    case "between":
    case "tiebreak":
      return "Next guesser, stand with your back to the TV.";
    case "done":
      return "The rewards have gone out. Only the phones know who.";
    default:
      return "";
  }
}

function Charades({ v }: { v: TvView }) {
  const c = v.charades!;
  const relay = relayFor(c.mission);
  const title = useRef<HTMLHeadingElement>(null);
  const shown = c.status === "turn" ? c.current : null;
  // Each new title lands in a puff of chalk, just as it settles.
  useEffect(() => {
    if (!shown || stillness()) return;
    const id = setTimeout(() => {
      const r = rectOf(title.current);
      if (r) burst({ kind: "puff", rect: r });
    }, 340);
    return () => clearTimeout(id);
  }, [shown]);
  if (c.status === "rules") {
    return (
      <div className={s.charRules}>
        <p className={s.eyebrow}>{relay.name} · the rules</p>
        <ol className={s.rules}>
          {relay.rules(c.seconds).map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>
        {v.teams.length > 0 && (
          <div className={s.rulesTeams}>
            {v.teams.map((team) => (
              <div key={team.name} className={s.rulesTeam}>
                <p className={s.teamName}>Team {team.name}</p>
                <p>{team.members.map((p) => p.name).join(" · ")}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (c.status === "ready") {
    const team = v.teams.find((t) => t.name === activeTeam(c));
    return (
      <div className={s.charTurn}>
        <div className={s.charStage}>
          <p className={s.eyebrow}>{c.tied.length ? "Tiebreak" : relay.name}</p>
          <h1 className={s.big}>Ready, Team {activeTeam(c)}?</h1>
          {team && <p className={s.charMembers}>{team.members.map((p) => p.name).join(" · ")}</p>}
          <p className={s.sub}>Pick your guesser. Guesser: back to the TV. Everyone else: face the TV.</p>
          <p className={s.charLength}>{c.seconds} seconds</p>
        </div>
        <CharadesBoard c={c} />
      </div>
    );
  }
  if (c.status === "turn") {
    return (
      <div className={s.charTurn}>
        <div className={s.charStage}>
          <p className={s.eyebrow}>
            {c.tied.length ? "Tiebreak · " : ""}Team {activeTeam(c)}
          </p>
          <h1 ref={title} key={c.current ?? ""} className={`${s.charTitle} ${s.charLand}`}>
            {c.current ?? `Out of ${relay.unit}s`}
          </h1>
          {v.timer && <TvClock timer={v.timer} className={s.timerHuge} />}
          {c.pausedMs != null && <p className={s.charPaused}>Paused</p>}
        </div>
        <CharadesBoard c={c} />
      </div>
    );
  }
  const next = nextTeam(c);
  return (
    <div className={s.charTurn}>
      <div className={s.charStage}>
        <p className={s.eyebrow}>{c.status === "tiebreak" ? `Tiebreak · ${c.seconds} seconds each` : c.status === "done" ? relay.name : `Team ${activeTeam(c)} is done`}</p>
        {c.status === "done" ? (
          <h1 className={s.big}>Team {c.winner} wins</h1>
        ) : c.status === "tiebreak" ? (
          <>
            <h1 className={s.big}>{listNames(c.tied.map((t) => `Team ${t}`))} are tied</h1>
            {next && <p className={s.sub}>Next: Team {next}</p>}
          </>
        ) : (
          <h1 className={s.big}>{next ? `Next: Team ${next}` : "Every team has played"}</h1>
        )}
      </div>
      <CharadesBoard c={c} />
    </div>
  );
}

/** All four teams, in play order, with the team on now (or the winner) marked. */
function CharadesBoard({ c }: { c: C }) {
  const mark = c.status === "done" ? c.winner : c.status === "turn" || c.status === "ready" ? activeTeam(c) : null;
  return (
    <ol className={s.charBoard} aria-label="Scores">
      {Object.entries(c.scores).map(([team, n]) => (
        <li key={team} className={team === mark ? s.charOn : c.tied.length && !c.tied.includes(team) ? s.charOut : ""}>
          <span className={s.scoreName}>Team {team}</span>
          <span className={s.charN}>{n}</span>
        </li>
      ))}
    </ol>
  );
}

function Trivia({ v }: { v: TvView }) {
  const t = v.trivia!;
  const open = t.status === "question";
  const now = useServerNow(open, 200);
  const span = t.deadline - t.startedAt;
  const left = Math.max(0, t.deadline - now);
  const total = t.counts ? t.counts.reduce((a, b) => a + b, 0) : 0;
  return (
    <div className={s.trivia}>
      <p className={s.eyebrow}>
        Trivia Sprint · question {t.index + 1} of {t.total}
      </p>
      <h1 className={s.question}>{t.question.q}</h1>
      {open && (
        <div className={s.timeBar} aria-hidden>
          <span style={{ transform: `scaleX(${span > 0 ? left / span : 0})` }} />
        </div>
      )}
      <ol className={s.answers}>
        {t.question.answers.map((a, i) => {
          const right = !open && t.correct === i;
          const n = t.counts?.[i] ?? 0;
          return (
            <li key={i} className={`${s.answer} ${right ? s.answerRight : ""} ${!open && !right ? s.answerDim : ""}`}>
              <span className={s.letter}>{"ABCD"[i]}</span>
              <span className={s.answerText}>{a}</span>
              {!open && <span className={s.answerN}>{n}</span>}
              {!open && <span className={s.answerBar} style={{ transform: `scaleX(${total ? n / total : 0})` }} aria-hidden />}
            </li>
          );
        })}
      </ol>
      {open ? (
        <p className={s.count}>
          <strong>{t.answered}</strong> answered · {Math.ceil(left / 1000)}s
        </p>
      ) : (
        <Scoreboard rows={t.scoreboard} limit={5} compact />
      )}
    </div>
  );
}

/** Trivia's final board: every alive player who played, in columns, so 16 to 20 rows fit one screen. */
function FinalScores({ rows, suffix = "" }: { rows: { id: string; name: string; score: number }[]; suffix?: string }) {
  const cols = rows.length > 24 ? 3 : rows.length > 8 ? 2 : 1;
  return (
    <ol className={s.finalScores} style={{ "--cols": cols, "--rows": Math.max(1, Math.ceil(rows.length / cols)) } as React.CSSProperties}>
      {rows.map((r, i) => (
        <li key={r.id}>
          <span className={s.rank}>{i + 1}</span>
          <span className={s.scoreName}>{r.name}</span>
          <span className={s.scoreN}>
            {r.score.toLocaleString()}
            {suffix}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Scoreboard({ rows, limit, compact }: { rows: { id: string; name: string; score: number }[]; limit: number; compact?: boolean }) {
  return (
    <ol className={`${s.scores} ${compact ? s.scoresCompact : ""}`}>
      {rows.slice(0, limit).map((r, i) => (
        <li key={r.id}>
          <span className={s.rank}>{i + 1}</span>
          <span className={s.scoreName}>{r.name}</span>
          <span className={s.scoreN}>{r.score.toLocaleString()}</span>
        </li>
      ))}
    </ol>
  );
}

/* ---------------- round table ---------------- */

function Discuss({ v }: { v: TvView }) {
  const sticker = v.players.find((p) => p.out?.how === "sticker" && p.out.r === v.round);
  return (
    <>
      <p className={s.eyebrow}>{v.inFireLoop ? "The fire still burns" : "The Round Table"}</p>
      {v.timer ? <TvClock timer={v.timer} className={s.timerHuge} /> : <h1 className={s.big}>Talk it out</h1>}
      {v.inFireLoop && v.fireMsg && <p className={s.sub}>{v.fireMsg}</p>}
      {sticker && (
        <p className={s.sticker}>
          {LINES.sticker(sticker.name)}{" "}
          {sticker.role && (
            <span className={sticker.role === "traitor" ? "t-traitor" : "t-faithful"}>{sticker.role === "traitor" ? "Traitor." : "Faithful."}</span>
          )}
        </p>
      )}
    </>
  );
}

/** Every player in their seat around the medallion, starting at the head of the table. Out players stay seated, faded and struck. */
function RoundTable({ players, gauge, children }: { players: P[]; gauge?: { n: number; of: number }; children: React.ReactNode }) {
  const n = Math.max(1, players.length);
  return (
    <div className={s.table}>
      <Medallion gauge={gauge} />
      <div className={s.tableCenter}>{children}</div>
      <ol className={s.seats} aria-label="Players">
        {players.map((p, i) => {
          const a = -Math.PI / 2 + (i / n) * 2 * Math.PI;
          const out = p.status !== "alive";
          return (
            <li
              key={p.id}
              className={`${s.seat} ${out ? s.seatOut : ""}`}
              style={{ left: `${50 + 45 * Math.cos(a)}%`, top: `${50 + 44 * Math.sin(a)}%` }}
            >
              {p.name}
              {p.role && <span className={`${s.seatRole} ${p.role === "traitor" ? "t-traitor" : "t-faithful"}`}> · {p.role === "traitor" ? "T" : "F"}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const SLATE_CADENCE_MS = 600;
const SLATE_LANDS_MS = 450;

function Reveal({ v }: { v: TvView }) {
  const shown = v.rt.shown;
  const total = Math.max(v.rt.total, shown.length);
  const cols = total <= 8 ? 4 : total <= 25 ? 5 : total <= 36 ? 6 : 7;
  const rows = Math.max(1, Math.ceil(total / cols));
  // Slates already up when this screen mounts stay up; each later batch turns one by one, left to right.
  const prev = useRef(shown.length);
  const delays = useRef(new Map<number, number>());
  const due = useRef(new Map<number, number>());
  for (let i = prev.current; i < shown.length; i++) {
    if (!delays.current.has(i)) {
      delays.current.set(i, (i - prev.current) * SLATE_CADENCE_MS);
      // A vote joins the tally once its slate is half turned and readable.
      due.current.set(i, Date.now() + (i - prev.current) * SLATE_CADENCE_MS + SLATE_LANDS_MS);
    }
  }
  useEffect(() => {
    prev.current = shown.length;
  }, [shown.length]);

  // The tally builds in step with the slates rather than jumping ahead of them.
  const [landed, setLanded] = useState(shown.length);
  const slateEls = useRef<(HTMLLIElement | null)[]>([]);
  useEffect(() => {
    if (landed > shown.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setLanded(shown.length);
      return;
    }
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let i = landed; i < shown.length; i++) {
      const wait = Math.max(0, (due.current.get(i) ?? 0) - Date.now());
      timers.push(
        setTimeout(() => {
          setLanded((n) => Math.max(n, i + 1));
          // Chalk dust shakes off as the slate comes down.
          const r = rectOf(slateEls.current[i]);
          if (r) burst({ kind: "dust", rect: r });
        }, wait),
      );
    }
    return () => timers.forEach(clearTimeout);
  }, [shown.length, landed]);
  const counts: Record<string, number> = {};
  for (const x of shown.slice(0, landed)) counts[x.target] = (counts[x.target] ?? 0) + x.weight;
  const tally = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...tally.map(([, n]) => n));

  return (
    <div className={s.reveal}>
      <div className={s.revealLeft}>
        <p className={s.eyebrow}>
          The votes · {shown.length} of {v.rt.total}
        </p>
        {shown.length === 0 ? <p className={s.waiting}>Who will go first?</p> : <span aria-hidden />}
        <ol className={s.slates} style={{ "--cols": cols, "--rows": rows } as React.CSSProperties}>
          {Array.from({ length: total }, (_, i) => {
            const x = shown[i];
            const turned = x && delays.current.has(i);
            return (
              <li
                key={i}
                ref={(el) => {
                  slateEls.current[i] = el;
                }}
                className={`${s.slate} ${x ? s.slateUp : ""} ${turned ? s.slateLand : ""} ${x && i === shown.length - 1 ? s.slateLatest : ""}`}
                style={turned ? ({ "--d": `${delays.current.get(i)}ms` } as React.CSSProperties) : undefined}
              >
                <div className={s.slateInner} style={x ? { transitionDelay: `${delays.current.get(i) ?? 0}ms` } : undefined}>
                  <div className={s.slateBack} aria-hidden />
                  <div className={s.slateFace}>
                    {x && (
                      <>
                        <span className={s.slateVoter}>{nameOf(v, x.voter)}</span>
                        <span className={s.sr}> voted for </span>
                        <span className={s.slateTarget}>{nameOf(v, x.target)}</span>
                        {x.dagger && <span className={s.dagger}>x2, Dagger</span>}
                      </>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      <ol className={s.tally} aria-label="Tally">
        {tally.map(([id, n]) => (
          <li key={id}>
            <span className={s.tallyName}>{nameOf(v, id)}</span>
            <span className={s.tallyTrack}>
              <span style={{ transform: `scaleX(${n / max})` }} />
            </span>
            <span className={s.tallyN}>{n}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Banished({ v }: { v: TvView }) {
  const b = v.rt.banished;
  if (!b) return null;
  const role = b.role;
  return (
    <div className={s.banished}>
      <p className={s.eyebrow}>Banished</p>
      {/* The name arrives letter by letter in gold foil; once the allegiance is read it is simply there. */}
      <h1 className={`${s.mega} ${s.foilName}`} aria-label={b.name}>
        <Letters text={b.name} animate={!role} />
      </h1>
      <div className={`${s.allegiance} ${role ? s.cracked : ""} ${role === "traitor" ? s.isTraitor : role ? s.isFaithful : ""}`}>
        <SealCrack cracked={!!role} />
        <span className={s.allegianceWord}>{role === "traitor" ? "Traitor" : role ? "Faithful" : ""}</span>
      </div>
    </div>
  );
}

const LETTER_MS = 120;

/** Words stay whole on a line; each letter is its own foil piece, 120 ms after the last. */
function Letters({ text, animate }: { text: string; animate: boolean }) {
  let n = 0;
  return (
    <>
      {text.split(/(\s+)/).map((w, wi) =>
        /^\s+$/.test(w) ? (
          " "
        ) : (
          <span key={wi} className={s.word}>
            {Array.from(w).map((ch, ci) => (
              <span key={ci} className={`${s.letter} ${animate ? s.letterIn : ""}`} style={animate ? { animationDelay: `${n++ * LETTER_MS}ms` } : undefined}>
                {ch}
              </span>
            ))}
          </span>
        ),
      )}
    </>
  );
}

/** A count whose number ticks with a brass glint each time it moves. */
function Tally({ n }: { n: number }) {
  return (
    <strong key={n} className={s.tick}>
      {n}
    </strong>
  );
}

/* ---------------- breakfast, game over ---------------- */

function Breakfast({ v }: { v: TvView }) {
  const r = v.breakfast?.result;
  if (!r) {
    return (
      <>
        <p className={s.eyebrow}>Round {v.round}</p>
        <h1 className={s.big}>Good morning</h1>
        <p className={s.sub}>Who made it through the night?</p>
      </>
    );
  }
  if (!r.murdered.length) {
    return (
      <>
        {r.shieldHeld && <ShieldMark />}
        <h1 className={s.big}>
          {r.shieldHeld ? "Nobody was murdered. A Shield held." : r.recruit ? "Nobody was murdered." : "Everyone survived the night."}
        </h1>
      </>
    );
  }
  return (
    <>
      <p className={s.eyebrow}>Murdered in the night</p>
      <ul className={s.ash}>
        {r.murdered.map((id, i) => (
          <AshName key={id} name={nameOf(v, id)} order={i} />
        ))}
      </ul>
      {r.shieldHeld && (
        <p className={`${s.sub} ${s.shieldLine}`}>
          <ShieldMark />
          A Shield held.
        </p>
      )}
    </>
  );
}

const BURN_DELAY_MS = 800;
const BURN_MS = 1400;

/** A murdered name: parchment, then a burn edge climbs it and leaves it ash-grey, shedding embers as it goes. */
function AshName({ name, order }: { name: string; order: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const wait = BURN_DELAY_MS + order * 350;
  useEffect(() => {
    if (stillness()) return;
    const id = setTimeout(() => {
      const r = rectOf(ref.current);
      if (r) burst({ kind: "ash", rect: r, ms: BURN_MS });
    }, wait);
    return () => clearTimeout(id);
  }, [wait]);
  return (
    <li>
      <span ref={ref} className={s.burn} style={{ animationDelay: `${wait}ms` }}>
        {name}
      </span>
    </li>
  );
}

function Over({ v }: { v: TvView }) {
  const f = v.final;
  // The Faithful turn over first, quickly; a beat; then the Traitors, slowly.
  const faithfulN = v.players.filter((p) => p.role !== "traitor").length;
  let fi = 0;
  let ti = 0;
  const turnAt = (p: P) => (p.role === "traitor" ? faithfulN * 70 + 700 + ti++ * 280 : fi++ * 70);
  // The winning side's group first. Within a group, whoever is still standing, then the rest by when they went out.
  const order: ("traitor" | "faithful")[] = v.winner === "traitors" ? ["traitor", "faithful"] : ["faithful", "traitor"];
  const groups = order.map((role) => ({
    role,
    players: v.players
      .filter((p) => (p.role === "traitor") === (role === "traitor"))
      .sort((a, b) => Number(b.status === "alive") - Number(a.status === "alive") || (b.out?.r ?? 0) - (a.out?.r ?? 0)),
  }));
  // Delays follow the flip order (Faithful, then Traitors), whichever group is drawn first.
  const delays = new Map<string, number>();
  for (const role of ["faithful", "traitor"] as const) for (const p of groups.find((g) => g.role === role)!.players) delays.set(p.id, turnAt(p));
  return (
    <div className={s.over}>
      <h1 className={`${s.big} ${v.winner === "traitors" ? s.winTraitors : s.winFaithful}`}>
        <span className={s.foilSweep}>{v.winner === "traitors" ? "The Traitors win" : "The Faithful win"}</span>
      </h1>
      <div className={s.roleGroups}>
        {groups.map((g) => (
          <section key={g.role} className={s.roleGroup} aria-label={g.role === "traitor" ? "Traitors" : "Faithful"}>
            <p className={s.eyebrow}>{g.role === "traitor" ? "The Traitors" : "The Faithful"}</p>
            <ul className={s.roleCards}>
              {g.players.map((p) => {
                const standing = p.status === "alive";
                return (
                  <li
                    key={p.id}
                    className={`${s.roleCard} ${p.role === "traitor" ? s.rcTraitor : s.rcFaithful} ${standing ? s.rcStanding : s.rcFallen}`}
                    style={{ "--d": `${delays.get(p.id) ?? 0}ms` } as React.CSSProperties}
                  >
                    <span className={s.rcName}>{p.name}</span>
                    <span className={s.rcRole}>{p.role === "traitor" ? "Traitor" : "Faithful"}</span>
                    <span className={s.rcFate}>
                      {standing ? "Still standing" : `${p.out?.how === "banished" ? "Banished" : "Murdered"} · round ${p.out?.r ?? "?"}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {f && (
        <div className={s.overCols}>
          {f.chat.length > 0 && (
            <div>
              <p className={s.eyebrow}>What the Traitors said</p>
              <ul className={s.quotes}>
                {f.chat.slice(-5).map((m, i) => (
                  <li key={i}>
                    <span>{m.from}</span> &ldquo;{m.text}&rdquo;
                  </li>
                ))}
              </ul>
            </div>
          )}
          {f.ghosts.length > 0 && (
            <div>
              <p className={s.eyebrow}>Ghost predictions</p>
              <ul className={s.plain}>
                {f.ghosts.slice(0, 5).map((g) => (
                  <li key={g.id}>
                    {g.name}{" "}
                    <span>
                      {g.hits} of {g.picks} right
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {f.suspects.length > 0 && (
            <div>
              <p className={s.eyebrow}>Most suspected</p>
              <ul className={s.plain}>
                {f.suspects.map((x) => (
                  <li key={x.id} className={x.traitor ? "t-traitor" : ""}>
                    {x.name} <span>{x.n}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------- chrome ---------------- */

function Roster({ players }: { players: P[] }) {
  return (
    <aside className={s.roster} aria-label="Players">
      <ul>
        {players.map((p) => (
          <li key={p.id} className={p.status !== "alive" ? s.rosterOut : ""}>
            {p.name}
            {p.role && <span className={p.role === "traitor" ? "t-traitor" : "t-faithful"}> · {p.role === "traitor" ? "T" : "F"}</span>}
          </li>
        ))}
      </ul>
    </aside>
  );
}
