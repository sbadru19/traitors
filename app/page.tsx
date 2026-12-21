import Link from "next/link";
import { JoinForm } from "./JoinForm";
import s from "./landing.module.css";

/** The front door: guests enter a code, hosts create a game. */
export default function Landing() {
  return (
    <main className={s.wrap}>
      <div className="candle" aria-hidden />
      <p className="eyebrow">A party game for your living room</p>
      <h1 className={s.title}>Traitors</h1>
      <p className={`lede ${s.lede}`}>Got a code from your host? Enter it to take your seat.</p>
      <JoinForm />
      <p className="muted">No code? Scan the QR code on the TV and type your name.</p>
      <div className={s.hostBox}>
        <p className={s.hostLede}>Hosting tonight?</p>
        <p className="muted">
          Set up a game in a few minutes: your guests, your missions, your trivia. Free, no account, nothing to install. Every guest plays on their
          own phone and the room watches one TV.
        </p>
        <Link className="btn big block" href="/new">
          Create a game
        </Link>
        <p className={s.foot}>
          First time? <Link href="/how-to-host">Read how to host</Link>: what you need, the three screens, and how the night runs.
        </p>
        <p className={s.foot}>
          Already made one? <Link href="/host">Open your host screen</Link> · <Link href="/tv">Open the TV</Link>
        </p>
      </div>
    </main>
  );
}
