import { JoinForm } from "../JoinForm";
import { NameForm } from "../NameForm";
import s from "../landing.module.css";
import { playerSession } from "@/lib/http";
import { Service } from "@/lib/service";

export const dynamic = "force-dynamic";

/**
 * A game's own front door, the address on the TV's QR code. While the host takes sign-ups it asks
 * for a name; otherwise it asks for the code the host gave out. A phone that already holds a seat
 * here is sent back to it.
 */
export default async function GameDoor({ params }: { params: Promise<{ game: string }> }) {
  const { game } = await params;
  const gid = game.toLowerCase().slice(0, 24);
  const state = await new Service().loadState(gid).catch(() => null);
  const sess = state ? await playerSession().catch(() => null) : null;
  const me = state && sess && sess.g === gid ? state.players.find((p) => p.id === sess.p && p.status !== "left" && (p.sess ?? 0) === (sess.s ?? 0)) : null;
  const open = !!state && state.phase === "lobby" && state.settings.selfJoin;
  const wasOpen = !!state && !open && state.players.some((p) => p.self);
  return (
    <main className={s.wrap}>
      <div className="candle" aria-hidden />
      <p className="eyebrow">{state ? "Traitors" : "No such game"}</p>
      <h1 className={s.gameTitle}>{state ? state.settings.title : "This castle is empty"}</h1>
      {!state ? (
        <>
          <p className={`lede ${s.lede}`}>There is no game at this address. It may have ended, or the link may be wrong.</p>
          <p className={s.foot}>
            <a href="/">Back to the front door</a>
          </p>
        </>
      ) : me ? (
        <>
          <p className={`lede ${s.lede}`}>You&apos;re in, {me.name}.</p>
          <a className={`btn primary big block ${s.seatLink}`} href="/play">
            Back to your seat
          </a>
        </>
      ) : open ? (
        <>
          <p className={`lede ${s.lede}`}>Type your first name to take your seat.</p>
          <NameForm game={gid} />
          <details className={s.already}>
            <summary>Already signed up on another phone?</summary>
            <p className="muted">Enter the code from that phone, or ask the host for it.</p>
            <JoinForm />
          </details>
        </>
      ) : (
        <>
          <p className={`lede ${s.lede}`}>
            {wasOpen ? "Sign-ups are closed. If you already have a seat, enter your code to get back to it." : "Enter the code from your host to take your seat."}
          </p>
          <JoinForm />
          <p className={s.foot}>{wasOpen ? "Not in yet? Ask the host to add you." : "Don't have a code? Ask the host."}</p>
        </>
      )}
    </main>
  );
}
