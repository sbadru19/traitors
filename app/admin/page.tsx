import type { Metadata } from "next";
import { cookies } from "next/headers";
import { adminFrom, adminKey, loadAdmin } from "@/lib/admin";
import type { GameLogRow, GameLogView } from "@/lib/gamelog";
import { Service } from "@/lib/service";
import { getStore } from "@/lib/store";
import type { UsageCount, UsageLog, UsageRow } from "@/lib/usage";
import { AdminSignIn, AdminTools, When } from "./client";
import s from "./admin.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Game log · Traitors", robots: { index: false, follow: false, nocache: true } };

/** What a part of the page says when its data couldn't be read. */
const NOT_LOADED = "This part could not be loaded. Try again in a minute.";

/** The site owner's private record of every game created here. Not linked from anywhere. */
export default async function GameLogPage() {
  if (!adminKey()) {
    return (
      <main className="signin">
        <p className="eyebrow">Traitors</p>
        <h1>Game log</h1>
        <p className="muted">The game log isn&apos;t set up on this site.</p>
      </main>
    );
  }
  const jar = await cookies();
  if (!adminFrom((n) => jar.get(n)?.value)) return <AdminSignIn />;

  const { log, usage } = await loadAdmin(new Service(), getStore());

  return (
    <main className={s.page}>
      <header className={s.head}>
        <p className="eyebrow">Traitors</p>
        <h1 className={s.title}>Game log</h1>
        <AdminTools />
      </header>

      {log ? <Games log={log} /> : <p className="muted">{NOT_LOADED}</p>}

      <OtherSites usage={usage} />
    </main>
  );
}

/** Every game run here: the summary over all of them, the table over the latest. */
function Games({ log }: { log: GameLogView }) {
  const { rows, total, recent, hosts } = log;
  return (
    <>
      <dl className={s.summary}>
        <div>
          <dt>Games</dt>
          <dd>{total}</dd>
        </div>
        <div>
          <dt>Last 30 days</dt>
          <dd>{recent}</dd>
        </div>
        <div>
          <dt>Hosts</dt>
          <dd>{hosts}</dd>
        </div>
      </dl>

      {rows.length === 0 ? (
        <p className="muted">No games yet.</p>
      ) : (
        <>
          {total > rows.length && <p className={s.lede}>{`Showing the latest ${rows.length} of ${total} games.`}</p>}
          <table className={s.table} role="table">
            <thead>
              <tr role="row">
                <th role="columnheader" scope="col">Created</th>
                <th role="columnheader" scope="col">Game</th>
                <th role="columnheader" scope="col">Host</th>
                <th role="columnheader" scope="col">Guests</th>
                <th role="columnheader" scope="col" className={s.num}>Players</th>
                <th role="columnheader" scope="col">Started</th>
                <th role="columnheader" scope="col">Finished</th>
                <th role="columnheader" scope="col">Last active</th>
                <th role="columnheader" scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Row key={`${r.slug}:${r.createdAt}`} r={r} />
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

/** What the owner's other game sites logged, one row per site per day. Every value in it is plain text. */
function OtherSites({ usage }: { usage: UsageLog | null }) {
  return (
    <section className={s.section} aria-labelledby="other-sites">
      <h2 id="other-sites" className={s.subtitle}>
        Other game sites
      </h2>
      {usage ? <UsageTable usage={usage} /> : <p className="muted">{NOT_LOADED}</p>}
    </section>
  );
}

function UsageTable({ usage }: { usage: UsageLog }) {
  const { rows, recentSites, total, more } = usage;
  return (
    <>
      {rows.length === 0 ? (
        <p className="muted">No activity yet.</p>
      ) : (
        <>
          <p className={s.lede}>
            {recentSites === 0
              ? "No sites used in the last 30 days."
              : `${recentSites} ${recentSites === 1 ? "site" : "sites"} used in the last 30 days.`}
            {more && ` Showing the latest ${rows.length} of ${total} days of activity.`}
          </p>
          <table className={s.table} role="table">
            <thead>
              <tr role="row">
                <th role="columnheader" scope="col">Site</th>
                <th role="columnheader" scope="col">Day</th>
                <th role="columnheader" scope="col">First activity</th>
                <th role="columnheader" scope="col">Last activity</th>
                <th role="columnheader" scope="col">What was played</th>
                <th role="columnheader" scope="col">Where</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <UsageLine key={`${r.site}:${r.day}`} r={r} />
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

const counts = (xs: UsageCount[]) => xs.map((x) => `${x.label} ${x.count}`).join(", ");

/** "2026-12-20" as "Sun, Dec 20, 2026". The day is already a Chicago date, so it is shown as is. */
function dayText(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

function UsageLine({ r }: { r: UsageRow }) {
  return (
    <tr role="row">
      <td role="cell" data-label="Site" className={s.gameCell}>
        <span className={s.gameTitle}>{r.name}</span>
      </td>
      <td role="cell" data-label="Day">
        <time dateTime={r.day} className={s.when}>
          {dayText(r.day)}
        </time>
      </td>
      <td role="cell" data-label="First activity">{r.first ? <When ms={r.first} /> : <span className="muted">Unknown</span>}</td>
      <td role="cell" data-label="Last activity">{r.last ? <When ms={r.last} /> : <span className="muted">Unknown</span>}</td>
      <td role="cell" data-label="What was played" className={s.wide}>
        {r.events.length ? counts(r.events) : <span className="muted">Nothing counted</span>}
      </td>
      <td role="cell" data-label="Where" className={s.wide}>
        {r.places.length ? counts(r.places) : <span className="muted">Unknown</span>}
      </td>
    </tr>
  );
}

function Row({ r }: { r: GameLogRow }) {
  return (
    <tr role="row">
      <td role="cell" data-label="Created">{r.createdAt ? <When ms={r.createdAt} /> : <span className="muted">Unknown</span>}</td>
      <td role="cell" data-label="Game" className={s.gameCell}>
        <div className={s.game}>
          {r.title && <span className={s.gameTitle}>{r.title}</span>}
          <a href={`/${r.slug}`}>/{r.slug}</a>
        </div>
      </td>
      <td role="cell" data-label="Host">{r.host || <span className="muted">Not given</span>}</td>
      <td role="cell" data-label="Guests">{r.joinMode === "signin" ? "Guests sign in" : "Host enters names"}</td>
      <td role="cell" data-label="Players" className={s.num}>
        {r.players}
      </td>
      <td role="cell" data-label="Started">{r.startedAt ? <When ms={r.startedAt} /> : <span className="muted">Not yet</span>}</td>
      <td role="cell" data-label="Finished">{r.finishedAt ? <When ms={r.finishedAt} /> : <span className="muted">Not yet</span>}</td>
      <td role="cell" data-label="Last active">{r.lastActiveAt !== null ? <When ms={r.lastActiveAt} /> : <span className="muted">Unknown</span>}</td>
      <td role="cell" data-label="Status">
        <span className={`${s.status} ${s[`st${r.status}`]}`}>{r.status}</span>
      </td>
    </tr>
  );
}
