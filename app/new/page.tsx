"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { post } from "@/lib/client";
import { DEFAULT_SETTINGS, missionById, sideMissionDef, suggestTraitors } from "@/lib/content";
import { TRIVIA_CATEGORIES } from "@/lib/trivia-bank";
import { slugify } from "@/lib/engine";
import type { Settings } from "@/lib/types";
import { useToast } from "../Toast";
import s from "./new.module.css";
import { JoinModePicker, MissionPicker, NumberSettings, PlaylistField, SideMissionPicker, TriviaPicker } from "./pickers";

const STEPS = ["Name", "Players", "Missions", "Secret missions", "Trivia", "Rules", "Create"] as const;
const DRAFT_KEY = "traitors.newGame";

interface Draft {
  title: string;
  /** Who is hosting. Only the site's own game log keeps it; no guest or TV sees it. */
  hostName: string;
  slug: string;
  slugTouched: boolean;
  names: string;
  settings: Settings;
}
/** A new draft starts with guests signing themselves in from the TV. The host can still choose to list the names. */
const fresh = (): Draft => ({ title: "", hostName: "", slug: "", slugTouched: false, names: "", settings: { ...DEFAULT_SETTINGS, selfJoin: true } });

const splitNames = (t: string) =>
  t
    .split(/[\n,]+/)
    .map((x) => x.trim())
    .filter(Boolean);

type Created = { id: string; pin: string };

/**
 * The setup wizard. One screen a step; the draft survives a refresh. The last step creates the game
 * and shows the host PIN and the TV address before opening the host screen, since the PIN is
 * the only way back in.
 */
export default function NewGame() {
  const router = useRouter();
  const { show: toast, node: toastNode } = useToast();
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>(fresh);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<Draft>;
        // A draft saved before the wizard asked for the host's name has none.
        setD({
          ...fresh(), ...saved, hostName: typeof saved.hostName === "string" ? saved.hostName : "",
          settings: { ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) },
        });
      }
    } catch {
      /* a bad draft is just a fresh one */
    }
  }, []);
  useEffect(() => {
    if (created) return;
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch {
      /* private mode, fine */
    }
  }, [d, created]);

  const names = useMemo(() => splitNames(d.names), [d.names]);
  const patch = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const setSettings = (p: Partial<Settings>) => setD((x) => ({ ...x, settings: { ...x.settings, ...p } }));
  const hasTrivia = d.settings.missions.includes("trivia");
  const hasTune = d.settings.missions.includes("tune");
  /** Guests sign up at the door on the night, so there are no names, and no headcount, yet. */
  const selfJoin = d.settings.selfJoin;

  /** The steps that apply: Trivia only when the Trivia Sprint is on. */
  const steps = STEPS.filter((x) => x !== "Trivia" || hasTrivia);
  const at = steps[Math.min(step, steps.length - 1)];
  const slugOk = /^[a-z0-9](?:[a-z0-9-]{1,22}[a-z0-9])$/.test(d.slug);

  function problem(): string | null {
    switch (at) {
      case "Name":
        if (!d.title.trim()) return "Give the game a name.";
        if (!d.hostName.trim()) return "Add your name.";
        if (d.hostName.trim().length > 40) return "Keep your name to 40 characters.";
        if (!slugOk) return "The address needs 3 to 24 letters, numbers, or hyphens.";
        return null;
      case "Players":
        if (selfJoin) return null;
        if (names.length < 5) return `Add at least 5 players (${names.length} so far).`;
        if (names.length > 40) return "This game supports up to 40 players.";
        return null;
      case "Missions":
        return d.settings.missions.length ? null : "Pick at least one mission.";
      case "Rules":
        if (selfJoin) return null;
        if (d.settings.traitors >= names.length / 2) return "Use fewer Traitors than half the players.";
        return null;
      default:
        return null;
    }
  }
  const blocker = problem();

  function next() {
    if (blocker) return toast(blocker);
    // Leaving the Players step suggests a Traitor count for the room, unless the host already set one.
    if (at === "Players" && !selfJoin && d.settings.traitors === DEFAULT_SETTINGS.traitors) setSettings({ traitors: suggestTraitors(names.length) });
    setStep((x) => Math.min(x + 1, steps.length - 1));
  }

  async function create() {
    if (busy) return;
    setBusy(true);
    const r = (await post("/api/games", { slug: d.slug, hostName: d.hostName.trim(), names: selfJoin ? [] : names, settings: d.settings })) as { ok: boolean; error?: string; id?: string; pin?: string };
    setBusy(false);
    if (!r.ok || !r.id || !r.pin) return toast(r.error ?? "That didn't work. Try again.");
    try {
      window.localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* fine */
    }
    setCreated({ id: r.id, pin: r.pin });
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied.", "info");
    } catch {
      toast("Couldn't copy. Press and hold the link to copy it instead.");
    }
  }

  if (created) {
    const bare = origin.replace(/^https?:\/\//, "");
    const pin = `${created.pin.slice(0, 3)} ${created.pin.slice(3)}`;
    const all = `Host screen: ${origin}/${created.id}/host (PIN ${pin})\nTV: ${origin}/${created.id}/tv\nGuests: ${origin}/${created.id}`;
    return (
      <main className={s.page}>
        <div className="candle" aria-hidden />
        <p className="eyebrow">Your game is ready</p>
        <h1 className={s.h1}>{d.title}</h1>
        <section className={s.panel}>
          <h2 className={s.h2}>Your host PIN</h2>
          <p className={s.pin}>{pin}</p>
          <p className="muted">
            To run the game from any phone or tablet, open <strong>{bare}/{created.id}/host</strong> and type this PIN. Write it down; it&apos;s also under
            Links on the host screen.
          </p>
        </section>
        <section className={s.panel}>
          <h2 className={s.h2}>The TV</h2>
          <p className="muted">
            On the laptop plugged into the TV, open <strong>{bare}/{created.id}/tv</strong>. No sign-in.{" "}
            {selfJoin
              ? "It shows the QR code guests scan and every name as it signs up, then everything the room may see."
              : "It shows every guest's name and code until they're in, then everything the room may see."}
          </p>
        </section>
        <section className={s.panel}>
          <h2 className={s.h2}>Your guests</h2>
          <p className="muted">
            {selfJoin ? (
              <>
                They scan the QR code on the TV, or go to <strong>{bare}/{created.id}</strong>, and type their name. When the room is ready, close sign-ups
                on the host screen, set the rules it suggests for that many players, and deal.
              </>
            ) : (
              <>
                They go to <strong>{bare}/{created.id}</strong> on their phone and type the code next to their name on the TV. You can also text each
                guest their code from the host screen.
              </>
            )}
          </p>
          <button className="btn block" onClick={() => copy(all)}>
            Copy all three
          </button>
        </section>
        <button className="btn primary big block" onClick={() => router.replace(`/${created.id}/host`)}>
          Open the host screen
        </button>
        {toastNode}
      </main>
    );
  }

  return (
    <main className={s.page}>
      <div className="candle" aria-hidden />
      <p className="eyebrow">New game</p>
      <ol className={s.steps} aria-label="Steps">
        {steps.map((x, i) => (
          <li key={x} className={i === step ? s.stepOn : i < step ? s.stepDone : ""}>
            <button type="button" className={s.stepBtn} disabled={i > step} onClick={() => setStep(i)}>
              {x}
            </button>
          </li>
        ))}
      </ol>

      {at === "Name" && (
        <section className={s.panel}>
          <h1 className={s.h1}>Name the game</h1>
          <label className="lbl" htmlFor="title">
            What the TV calls it
          </label>
          <input
            id="title"
            className="field"
            value={d.title}
            maxLength={40}
            placeholder="Sameer's Traitors"
            autoFocus
            onChange={(e) => {
              const title = e.target.value;
              // "Sameer's Traitors" suggests the address "sameer".
              const first = slugify((title.trim().split(/\s+/)[0] ?? "").replace(/['’]s?$/i, ""));
              patch({ title, slug: d.slugTouched ? d.slug : first, settings: { ...d.settings, title } });
            }}
          />
          <label className="lbl" htmlFor="host-name" style={{ marginTop: 16 }}>
            Your name
          </label>
          <input
            id="host-name"
            className="field"
            value={d.hostName}
            maxLength={40}
            autoComplete="name"
            placeholder="Sameer"
            onChange={(e) => patch({ hostName: e.target.value })}
          />
          <p className={s.hint}>So we know who&apos;s hosting. Guests don&apos;t see it.</p>
          <label className="lbl" htmlFor="slug" style={{ marginTop: 16 }}>
            Its address
          </label>
          <div className={s.slugRow}>
            <span className={s.slugHost}>{origin.replace(/^https?:\/\//, "") || "…"}/</span>
            <input
              id="slug"
              className={`field ${s.slugField}`}
              value={d.slug}
              maxLength={24}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="sameer"
              onChange={(e) => patch({ slug: slugify(e.target.value), slugTouched: true })}
            />
          </div>
          <p className={s.hint}>Your guests see this on the TV and in their codes. Short and easy to type wins. Letters, numbers, and hyphens.</p>
          <p className={s.hint}>
            First time hosting? <a href="/how-to-host" target="_blank" rel="noreferrer">Read how to host</a> first: what you need in the room, the three
            screens, and how the night runs.
          </p>
        </section>
      )}

      {at === "Players" && (
        <section className={s.panel}>
          <h1 className={s.h1}>Who&apos;s playing</h1>
          <JoinModePicker value={selfJoin} onChange={(v) => setSettings({ selfJoin: v })} />
          {selfJoin ? (
            <p className={s.hint}>
              Nothing to list. The game takes 5 to 40 players; you&apos;ll see who signed up on the host screen, and it suggests the Traitor count for that
              many. Hosts don&apos;t play.
            </p>
          ) : (
            <>
              <label className="lbl" htmlFor="names" style={{ marginTop: 16 }}>
                Guest names, one per line ({names.length})
              </label>
              <textarea id="names" className="field" rows={10} value={d.names} placeholder={"Maya\nBen\nCarla\nDev\n…"} onChange={(e) => patch({ names: e.target.value })} />
              <p className={s.hint}>
                First names are enough, as long as no two match. Each guest gets a private code. Hosts don&apos;t play: leave yourself off the list.
              </p>
            </>
          )}
        </section>
      )}

      {at === "Missions" && (
        <section className={s.panel}>
          <h1 className={s.h1}>Missions</h1>
          <p className="muted">One mission a round, in the order you check them. Winners get Shields and the Dagger. A mission never repeats, so pick at least as many as you have rounds.</p>
          <MissionPicker value={d.settings.missions} onChange={(missions) => setSettings({ missions })} />
        </section>
      )}

      {at === "Secret missions" && (
        <section className={s.panel}>
          <h1 className={s.h1}>Murder in plain sight</h1>
          <p className="muted">
            From round 2, one Traitor gets a secret task each round: pull it off on a Faithful before the Round Table, and that player is out on the
            spot. The room hears about it only when the table opens.
          </p>
          <SideMissionPicker
            rounds={d.settings.rounds}
            value={d.settings.sideMissions}
            onChange={(sideMissions) => setSettings({ sideMissions })}
            watcher={d.settings.watcher}
            onWatcher={(watcher) => setSettings({ watcher })}
          />
        </section>
      )}

      {at === "Trivia" && (
        <section className={s.panel}>
          <h1 className={s.h1}>Trivia categories</h1>
          <p className="muted">The Trivia Sprint draws ten questions from the categories you pick. Every category is written for a table of mixed ages.</p>
          <TriviaPicker value={d.settings.triviaCategories} onChange={(triviaCategories) => setSettings({ triviaCategories })} />
        </section>
      )}

      {at === "Rules" && (
        <section className={s.panel}>
          <h1 className={s.h1}>Rules</h1>
          <p className="muted">
            {selfJoin
              ? "These are a starting point. Once everyone has signed up, the host screen suggests the Traitors, murders, and banishments for that many players, and one tap sets them."
              : `The defaults run a good night for ${names.length} players. Change what you like; you can still adjust these from the host screen before roles are dealt.`}
          </p>
          <NumberSettings value={d.settings} onChange={setSettings} players={selfJoin ? undefined : names.length} />
          {hasTune && (
            <div style={{ marginTop: 18 }}>
              <PlaylistField value={d.settings.playlistUrl} onChange={(playlistUrl) => setSettings({ playlistUrl })} />
            </div>
          )}
        </section>
      )}

      {at === "Create" && (
        <section className={s.panel}>
          <h1 className={s.h1}>Ready?</h1>
          <dl className={s.review}>
            <div>
              <dt>Game</dt>
              <dd>
                {d.title} · {origin.replace(/^https?:\/\//, "")}/{d.slug}
              </dd>
            </div>
            <div>
              <dt>Host</dt>
              <dd>{d.hostName.trim()}</dd>
            </div>
            <div>
              <dt>Players</dt>
              <dd>{selfJoin ? "Guests sign themselves in on the night" : `${names.length}: ${names.join(", ")}`}</dd>
            </div>
            <div>
              <dt>Missions</dt>
              <dd>{d.settings.missions.map((id) => missionById(id)?.name ?? id).join(", ")}</dd>
            </div>
            <div>
              <dt>Secret missions</dt>
              <dd>
                {d.settings.sideMissions.filter(Boolean).length
                  ? d.settings.sideMissions.map((x, i) => (x ? `round ${i + 2}: ${sideMissionDef(x)?.name.toLowerCase() ?? x}` : null)).filter(Boolean).join(", ")
                  : "none"}
                {d.settings.sideMissions.filter(Boolean).length ? ` · watched by ${d.settings.watcher || "you"}` : ""}
              </dd>
            </div>
            {hasTrivia && (
              <div>
                <dt>Trivia</dt>
                <dd>{d.settings.triviaCategories.length ? d.settings.triviaCategories.map((id) => TRIVIA_CATEGORIES.find((c) => c.id === id)?.name ?? id).join(", ") : "every category"}</dd>
              </div>
            )}
            <div>
              <dt>Rules</dt>
              <dd>
                {d.settings.traitors} Traitors · {d.settings.murders} murders a night · {d.settings.banishments} banished a table · {d.settings.rounds} rounds · Fire at{" "}
                {d.settings.endgameAt} left
              </dd>
            </div>
          </dl>
          <p className="muted">
            {selfJoin
              ? "Creating the game makes your host PIN and opens sign-ups. You can still change every setting before you deal the roles."
              : "Creating the game makes every guest's code and your host PIN. You can still edit names and settings before you deal the roles."}
          </p>
        </section>
      )}

      <div className={s.bar}>
        <button type="button" className="btn big" disabled={step === 0 || busy} onClick={() => setStep((x) => Math.max(0, x - 1))}>
          Back
        </button>
        {at === "Create" ? (
          <button type="button" className={`btn primary big ${s.barMain}`} disabled={busy} onClick={create}>
            {busy ? "Creating…" : "Create the game"}
          </button>
        ) : (
          <button type="button" className={`btn primary big ${s.barMain}`} onClick={next}>
            Next
          </button>
        )}
      </div>
      {toastNode}
    </main>
  );
}
