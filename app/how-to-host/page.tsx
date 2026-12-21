import type { Metadata } from "next";
import Link from "next/link";
import s from "./guide.module.css";

export const metadata: Metadata = {
  title: "How to host Traitors",
  description: "What you need, how to set up, how the three screens work, and how the night runs.",
};

/** The host guide, short enough to read on a phone before the night. */
export default function HowToHost() {
  return (
    <main className={s.page}>
      <div className="candle" aria-hidden />
      <header className={s.head}>
        <p className="eyebrow">Host guide</p>
        <h1 className={s.title}>How to host Traitors</h1>
        <p className={`lede ${s.lede}`}>You run it from your phone. The room watches one TV. Every guest plays on their own phone.</p>
      </header>

      <section className={s.section} id="need">
        <h2 className={s.h2}>What you need</h2>
        <ul className={s.list}>
          <li>5 to 40 players with phones. Fifteen to twenty-five is the sweet spot.</li>
          <li>A host who doesn&apos;t play. That&apos;s you. A co-host helps in a big room.</li>
          <li>A TV with a laptop plugged in.</li>
          <li>For the missions you choose: cups and a long table for Flip Cup, a speaker and Spotify for Name That Tune, a sheet of stickers for the sticker mission.</li>
          <li>About three hours for three rounds.</li>
        </ul>
      </section>

      <section className={s.section} id="setup">
        <h2 className={s.h2}>Set up</h2>
        <ol className={s.steps}>
          <li>
            Tap <Link href="/new">Create a game</Link>. Name it and add your own name (guests never see it), choose how guests get in, pick the missions and trivia categories. The defaults are
            good.
          </li>
          <li>
            Write down the <strong>host PIN</strong> it gives you. Your host screen is <code>traitors.mithani.site/yourname/host</code>, and the PIN opens
            it on any phone.
          </li>
          <li>
            On the laptop at the TV, open <code>traitors.mithani.site/yourname/tv</code>. No sign-in.
          </li>
        </ol>
      </section>

      <section className={s.section} id="screens">
        <h2 className={s.h2}>Getting everyone in</h2>
        <p>
          <strong>If guests sign themselves in:</strong> the TV shows a QR code. Anyone who wants to play scans it and types their name, and the name
          appears on the TV. When the room is ready, tap <strong>Close sign-ups</strong> on the host screen. It suggests the Traitors, murders, and
          banishments for that many players; one tap sets them. Then deal. To seat someone without a phone handy, add their name on the host screen and
          give them the code it makes.
        </p>
        <p>
          <strong>If you listed the guests:</strong>{" "}
the TV shows your game&apos;s address and every guest&apos;s name with a code next to it. Each guest opens the address on their phone and types
          their code. As they come in, their code leaves the screen and a check mark takes its place. You can also text each guest their code from the host
          screen, or print cards.
        </p>
        <p>
          Either way, every guest has a code. A guest whose phone dies types that code on another phone and picks up where they were. It&apos;s on their
          phone in the lobby and under Codes on your host screen.
        </p>
      </section>

      <section className={s.section} id="night">
        <h2 className={s.h2}>Running the night</h2>
        <p>
          The host screen tells you what to do. Read the script at the top out loud, then tap the big button at the bottom. Undo takes back a wrong tap.
        </p>
        <ol className={s.steps}>
          <li>
            <strong>Deal roles.</strong> Each guest holds the seal on their phone to see Faithful or Traitor.
          </li>
          <li>
            <strong>Mission.</strong> Pick one and follow the panel. The app hands out the Shields and the Dagger.
          </li>
          <li>
            <strong>Round Table.</strong> Start the timer, open voting, reveal the votes on the TV, banish. From round 2 the table opens with a secret
            mission; the script tells you what to say.
          </li>
          <li>
            <strong>Night.</strong> Everyone chooses on their phone. Seal the night.
          </li>
          <li>
            <strong>Breakfast.</strong> Reveal the murders on the TV, one tap each. Then the next round.
          </li>
          <li>
            <strong>Fire of Truth.</strong> After the last round, everyone left votes to end or banish once more. If a Traitor is still standing, the
            Traitors win.
          </li>
        </ol>
      </section>

      <section className={s.section} id="fix">
        <h2 className={s.h2}>If something goes wrong</h2>
        <dl className={s.faq}>
          <div>
            <dt>Wrong tap</dt>
            <dd>Undo, twice.</dd>
          </div>
          <div>
            <dt>Someone saw a guest&apos;s code</dt>
            <dd>Codes panel, New code.</dd>
          </div>
          <div>
            <dt>Someone has to leave</dt>
            <dd>Safety, Sign out and remove.</dd>
          </div>
          <div>
            <dt>Lost the PIN</dt>
            <dd>It&apos;s under Links on any phone still signed in as host.</dd>
          </div>
        </dl>
      </section>

      <section className={s.section} id="after">
        <h2 className={s.h2}>Afterwards</h2>
        <p>
          Safety, Start a second game: same guests, same codes, new roles. With sign-ups, the door opens again so latecomers can join the second game.
          Games close on their own a week after your last tap.
        </p>
        <p className={s.cta}>
          <Link className="btn primary big" href="/new">
            Create a game
          </Link>
        </p>
      </section>
    </main>
  );
}
