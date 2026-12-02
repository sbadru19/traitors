import { JoinForm } from "../JoinForm";
import s from "../landing.module.css";
import { Service } from "@/lib/service";

export const dynamic = "force-dynamic";

/** A game's own front door, the address on the TV's QR code: its title and the code boxes. */
export default async function GameDoor({ params }: { params: Promise<{ game: string }> }) {
  const { game } = await params;
  const state = await new Service().loadState(game.toLowerCase().slice(0, 24)).catch(() => null);
  return (
    <main className={s.wrap}>
      <div className="candle" aria-hidden />
      <p className="eyebrow">{state ? "Traitors" : "No such game"}</p>
      <h1 className={s.gameTitle}>{state ? state.settings.title : "This castle is empty"}</h1>
      {state ? (
        <>
          <p className={`lede ${s.lede}`}>Enter the code from your host to take your seat.</p>
          <JoinForm />
          <p className={s.foot}>Don&apos;t have a code? Ask the host.</p>
        </>
      ) : (
        <>
          <p className={`lede ${s.lede}`}>There is no game at this address. It may have ended, or the link may be wrong.</p>
          <p className={s.foot}>
            <a href="/">Back to the front door</a>
          </p>
        </>
      )}
    </main>
  );
}
