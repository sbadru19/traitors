"use client";
import { useRouter } from "next/navigation";
import { HostSignIn } from "../HostSignIn";

/** A TV without a session: paste the TV link, land on that game's TV. */
export default function TvDoor() {
  const router = useRouter();
  return <HostSignIn title="The TV" role="tv" onDone={(id) => router.replace(`/${id}/tv`)} />;
}
