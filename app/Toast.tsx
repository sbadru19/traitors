"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** One toast at a time. `show(msg)` replaces whatever is up and resets the timer. */
export function useToast(ms = 4000) {
  const [msg, setMsg] = useState<{ text: string; kind: "error" | "info"; id: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback(
    (text: string, kind: "error" | "info" = "error") => {
      if (timer.current) clearTimeout(timer.current);
      setMsg({ text, kind, id: Date.now() });
      timer.current = setTimeout(() => setMsg(null), ms);
    },
    [ms],
  );
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const node = msg ? (
    <div
      key={msg.id}
      className={`toast ${msg.kind === "info" ? "info" : ""}`}
      role={msg.kind === "error" ? "alert" : "status"}
      onClick={() => setMsg(null)}
    >
      {msg.text}
    </div>
  ) : null;
  return { show, node };
}
