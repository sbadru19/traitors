"use client";
import { useEffect, useState } from "react";
import type { HostView } from "@/lib/views";
import { usePoll } from "@/lib/client";
import { useParams } from "next/navigation";
import { HostSignIn } from "../../../HostSignIn";
import s from "./cards.module.css";

type Resp = { v: string; view?: HostView; none?: boolean };

/** Twelve cards to a letter sheet: three across, four down. */
const PER_SHEET = 12;

/**
 * Printable join cards: one per guest, with their name, the site, and their code. The host prints
 * this page on letter paper (black and white), cuts along the guides, and hands each guest theirs.
 */
export default function Cards() {
  const { game: slug } = useParams<{ game: string }>();
  const { data, status, refresh } = usePoll<Resp>("/api/host/state", 5000);
  const [host, setHost] = useState("");
  useEffect(() => setHost(window.location.host), []);

  if (status === "signed-out") return <HostSignIn title="Cards" role="host" game={slug} onDone={() => refresh()} />;
  const v = data?.view;
  if (v && v.id !== slug) return <HostSignIn title="Cards" role="host" game={slug} signedInTo={v.id} onDone={() => refresh()} />;
  if (!v) {
    return (
      <main className={s.wrap}>
        <p className={s.note}>{data?.none ? "This game has ended." : status === "offline" ? "No connection." : "Loading…"}</p>
      </main>
    );
  }
  const sheets: HostView["players"][] = [];
  for (let i = 0; i < v.players.length; i += PER_SHEET) sheets.push(v.players.slice(i, i + PER_SHEET));

  return (
    <main className={s.wrap}>
      <div className={s.bar}>
        <p>
          {v.players.length} cards, {sheets.length} {sheets.length === 1 ? "sheet" : "sheets"}. Print on letter paper at 100%, then cut along the lines.
        </p>
        <div className={s.barBtns}>
          <a className="btn small" href={`/${v.id}/host`}>
            Back to host
          </a>
          <button className="btn primary small" onClick={() => window.print()}>
            Print
          </button>
        </div>
      </div>
      {sheets.map((sheet, i) => (
        <section className={s.sheet} key={i} aria-label={`Sheet ${i + 1}`}>
          {sheet.map((p) => (
            <article className={s.card} key={p.id}>
              <p className={s.name}>{p.name}</p>
              <ol className={s.steps}>
                <li>
                  <span className={s.n}>1</span>
                  <span>
                    Go to <b className={s.site}>{host ? `${host}/${v.id}` : v.id}</b>
                  </span>
                </li>
                <li>
                  <span className={s.n}>2</span>
                  <span>Enter your code</span>
                </li>
              </ol>
              <p className={s.code} aria-label={`Code ${p.code.split("").join(" ")}`}>
                {p.code}
              </p>
              <p className={s.go}>
                <span className={s.n}>3</span>
                <span>
                  Trust no one.
                  <br />
                  Let the game begin.
                </span>
              </p>
            </article>
          ))}
          {sheet.length < PER_SHEET &&
            Array.from({ length: PER_SHEET - sheet.length }, (_, k) => <div className={s.blank} key={`b${k}`} aria-hidden />)}
        </section>
      ))}
    </main>
  );
}
