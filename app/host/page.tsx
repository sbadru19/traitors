"use client";
import { useRouter } from "next/navigation";
import { HostSignIn } from "../HostSignIn";

/** A host device without a session: paste the host link, land on that game's host screen. */
export default function HostDoor() {
  const router = useRouter();
  return <HostSignIn title="Host" role="host" onDone={(id) => router.replace(`/${id}/host`)} />;
}
