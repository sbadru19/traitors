import type { Metadata } from "next";
import Link from "next/link";
import s from "./guide.module.css";

export const metadata: Metadata = {
  title: "How to host Traitors",
  description: "What you need, how to set the game up, how the three screens work, and how to run the night.",
};

/**
 * The host guide: everything a first-time host needs before, during, and after the night. Plain
 * instructions, in the order the night happens. Linked from the front door, the wizard, the host
 * screen, and the sign-in doors.
 */
export default function HowToHost() {
  return (
    <main className={s.page}>
      <div className="candle" aria-hidden />
      <header className={s.head}>
        <p className="eyebrow">Host guide</p>
        <h1 className={s.title}>How to host Traitors</h1>
        <p className={`lede ${s.lede}`}>
          One host, one TV, everyone else on their own phone. Setting up takes ten minutes. The night takes about three hours for three rounds.
        </p>
        <nav className={s.toc} aria-label="On this page">
          <a href="#need">What you need</a>
          <a href="#setup">Set up the game</a>
          <a href="#screens">The three screens</a>
          <a href="#night">Run the night</a>
          <a href="#fix">When something goes wrong</a>
          <a href="#after">After the game</a>
        </nav>
      </header>

      <section className={s.section} id="need">
        <h2 className={s.h2}>What you need</h2>
        <ul className={s.list}>
          <li>
            <strong>5 to 40 players</strong>, each with a phone that has signal or Wi-Fi. Fifteen to twenty-five is the sweet spot.
          </li>
          <li>
            <strong>A host who doesn&apos;t play.</strong> You run the game from your phone or a tablet and read a short script at each moment. A co-host helps
            with a big room and can watch for the secret missions.
          </li>
          <li>
            <strong>A TV</strong> with a laptop plugged in, or anything that can show a web page on the big screen. The TV shows only what the whole room
            may see.
          </li>
          <li>
            <strong>For the missions you pick:</strong> a long table and a plastic cup per player for Flip Cup; space in front of the TV for Charades Relay and
            Heads Up; a speaker and Spotify for Name That Tune; a sheet of small stickers if you run the sticker mission.
          </li>
          <li>
            <strong>About three hours</strong> for three rounds. Each round is a mission, a Round Table, a night, and a breakfast.
          </li>
        </ul>
      </section>

      <section className={s.section} id="setup">
        <h2 className={s.h2}>Set up the game</h2>
        <p>Do this a day or two ahead, or an hour before guests arrive. It is all on one page.</p>
        <ol className={s.steps}>
          <li>
            <strong>Open <Link href="/new">Create a game</Link>.</strong> Give the game a name, like &ldquo;Maya&apos;s Traitors&rdquo;, and an address, like
            <code>traitors.mithani.site/maya</code>. The address is what your guests type in and what the TV shows.
          </li>
          <li>
            <strong>Type the guest names</strong>, one per line. First names are fine as long as no two match. Leave yourself off the list: the host never
            plays.
          </li>
          <li>
            <strong>Pick the missions.</strong> One runs each round, in the order you check them, and none repeats. Pick at least as many missions as you have
            rounds. Each card says what the mission needs in the room.
          </li>
          <li>
            <strong>Pick the secret missions.</strong> From round 2, one Traitor gets a private task each round, like getting a sticker onto a Faithful&apos;s
            glass or toasting &ldquo;to the Faithful&rdquo; with one of them. Pull it off and that Faithful is out on the spot. Some tasks need a{" "}
            <strong>watcher</strong>: a co-host who isn&apos;t playing and keeps an eye on the room. Name them here, or leave it empty if that&apos;s you.
          </li>
          <li>
            <strong>Pick trivia categories</strong> if the Trivia Sprint is one of your missions. Ten questions are drawn from the categories you choose. Every
            category is written for a mixed-age table; the line under each says who it suits.
          </li>
          <li>
            <strong>Check the rules.</strong> The defaults fit your head count. Traitors, murders a night, how many leave at each Round Table, how many
            rounds, when the Fire of Truth lights, and how long the table talks. For Name That Tune, paste your own Spotify playlist or keep the house one.
          </li>
          <li>
            <strong>Create the game.</strong> You get two links. <strong>Copy the host link somewhere safe right away.</strong> It is the only way back into
            your host screen from another phone or after you clear your browser.
          </li>
        </ol>
        <p className={s.note}>
          You can change names and every setting from the host screen until you deal the roles. After the deal, settings lock for that game.
        </p>
      </section>

      <section className={s.section} id="screens">
        <h2 className={s.h2}>The three screens</h2>
        <div className={s.cards}>
          <article className={s.card}>
            <h3 className={s.h3}>The host link</h3>
            <p>
              Opens your host screen. It carries the script to read aloud, one big button for whatever comes next, Undo, every guest&apos;s code, and the
              Allegiances panel that shows who is a Traitor. <strong>Anyone with this link can run your game</strong>, so send it only to a co-host. To
              open the host screen on a second device, open the same link there.
            </p>
          </article>
          <article className={s.card}>
            <h3 className={s.h3}>The TV link</h3>
            <p>
              Open it on the laptop plugged into the TV. It shows the room everything public: who is in, the mission, the votes as you reveal them, who
              was murdered. It never shows a role, a code, or who holds a Shield. It cannot run the game, so it is safe on a screen everyone can see.
            </p>
          </article>
          <article className={s.card}>
            <h3 className={s.h3}>Guest codes</h3>
            <p>
              Every guest gets a five-character code. On the host screen, the Codes panel has a ready-to-text line for each guest with their link, and a
              page of printable cards. A guest taps their link, or goes to your game&apos;s address and types the code. The same code signs back in on any
              phone, so a dead battery is not a problem. Codes never appear on the TV.
            </p>
          </article>
        </div>
      </section>

      <section className={s.section} id="night">
        <h2 className={s.h2}>Run the night</h2>
        <p>
          The host screen always tells you what to do next. The script at the top is what you read aloud. The big button at the bottom is the next step.
          Tap it when you have finished reading. If you tap too soon, Undo takes back the last action.
        </p>
        <ol className={s.steps}>
          <li>
            <strong>Lobby.</strong> Guests join. The TV shows the address and a QR code and counts them in. Read the welcome once everyone is in; it explains
            the whole game to the room. Then tap Deal roles.
          </li>
          <li>
            <strong>Role reveal.</strong> Each guest presses and holds the seal on their phone to see Faithful or Traitor. The host screen counts who has
            looked. Then Start the game and Begin round 1.
          </li>
          <li>
            <strong>Mission.</strong> Pick one from the list and follow the panel. Trivia runs itself on the phones. Flip Cup deals teams and you mark first
            and second. Charades and Heads Up put the word on the TV and you tap Got it or Pass. Name That Tune cues each song and you tap who shouted it.
            The app hands out the Shields and the Dagger. Only the holders&apos; phones know.
          </li>
          <li>
            <strong>Round Table.</strong> Start the timer and let them talk. Open voting; every phone votes in secret. Close voting and reveal the votes one
            at a time on the TV. Banish, then Reveal allegiance when the banished player has said their piece. From round 2, the table opens with the
            secret mission: the script tells you exactly what to say and the panel shows you who had it.
          </li>
          <li>
            <strong>Night.</strong> Everyone looks down at their phone. Faithful name a suspect; Traitors choose their victims. Seal the night when everyone
            has locked in, or seal anyway if someone has wandered off.
          </li>
          <li>
            <strong>Breakfast.</strong> Read the opener, then reveal each murder on the TV one tap at a time, reading the line for each. Continue into the next
            round&apos;s mission.
          </li>
          <li>
            <strong>The Fire of Truth.</strong> After the last round, or once few enough players remain, everyone left votes to end the game or banish one
            more. Read the verdict. If any Traitor is still standing when the game ends, the Traitors win.
          </li>
        </ol>
        <p className={s.note}>
          The watcher&apos;s job, if you named one: stay out of the game, notice when the secret mission lands (a toast, a high five, two people leaving the
          room), and tell you who the victim was before the Round Table opens. They should say nothing else to anyone.
        </p>
      </section>

      <section className={s.section} id="fix">
        <h2 className={s.h2}>When something goes wrong</h2>
        <dl className={s.faq}>
          <div>
            <dt>A phone died or a tab closed.</dt>
            <dd>The guest opens your game&apos;s address on any phone and types their code. Everything is where they left it.</dd>
          </div>
          <div>
            <dt>Someone lost their code, or someone else saw it.</dt>
            <dd>Open the Codes panel on the host screen. Copy their line again, or tap New code: the old one stops working and you text the new one.</dd>
          </div>
          <div>
            <dt>You tapped the wrong thing.</dt>
            <dd>Undo, next to the big button. Tap it twice. It takes back the last host action, up to twenty steps.</dd>
          </div>
          <div>
            <dt>Someone has to leave.</dt>
            <dd>Safety, at the bottom of the host screen: Sign out and remove. They are out of every vote and count from then on.</dd>
          </div>
          <div>
            <dt>The TV isn&apos;t updating.</dt>
            <dd>Reload the page. The TV link signs it back in on its own.</dd>
          </div>
          <div>
            <dt>You lost the host link.</dt>
            <dd>
              It is under Links on any device that is still signed in as host. If no device is, the game cannot be opened again: create a new one and text
              new codes. This is why the wizard asks you to save it.
            </dd>
          </div>
          <div>
            <dt>Two hosts tapped at once.</dt>
            <dd>The second tap is refused and that screen refreshes. Nothing happens twice.</dd>
          </div>
        </dl>
      </section>

      <section className={s.section} id="after">
        <h2 className={s.h2}>After the game</h2>
        <ul className={s.list}>
          <li>
            <strong>Play again tonight.</strong> Safety, Start a second game: same guests, same codes, new roles. Nobody signs in again. Change the missions
            or trivia in Setup before you deal.
          </li>
          <li>
            <strong>Close the game</strong> from Safety when you are done, or leave it: every game closes on its own a week after your last action, and
            the address frees up.
          </li>
        </ul>
        <p className={s.cta}>
          <Link className="btn primary big" href="/new">
            Create a game
          </Link>
        </p>
      </section>
    </main>
  );
}
