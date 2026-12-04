"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef } from "react";

import type { ClaimEvent } from "../../../shared/quests";
import type { QuestsView } from "@/lib/api/quests";

const PREFIX: Record<ClaimEvent["kind"], string> = { command: "$ ", pass: "✓ ", fail: "✗ ", info: "" };
const COLOUR: Record<ClaimEvent["kind"], string> = {
  command: "text-[#8fa3e8]",
  pass: "text-[#34c768]",
  fail: "text-[#ff7a6b]",
  info: "text-[#22b34c]",
};

type Line = { key: string; kind: ClaimEvent["kind"]; text: string };

/**
 * `ghost --listen`: the real verification log for the soul's claims on this grave, oldest first. Every line
 * is plain text from the server. New lines are typed in; lines already shown stay put (stable keys).
 */
export function GhostTerminal({ graveName, view, signedIn }: { graveName: string; view: QuestsView | null; signedIn: boolean }) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);

  const lines: Line[] = useMemo(() => {
    const out: Line[] = [{ key: "listen", kind: "command", text: `ghost --listen ${graveName}` }];
    const events = (view?.claims ?? [])
      .flatMap((c) => c.events.map((e, i) => ({ ...e, key: `${c.questId}-${i}-${e.at}` })))
      .sort((a, b) => a.at.localeCompare(b.at));
    if (!signedIn) {
      out.push({ key: "hint", kind: "info", text: "…the candle flickers. sign in to take a quest." });
    } else if (events.length === 0) {
      out.push({ key: "flicker", kind: "info", text: "…the candle flickers. something is watching." });
      out.push({ key: "first", kind: "info", text: "take a quest to begin." });
    } else {
      for (const e of events) out.push({ key: e.key, kind: e.kind, text: e.text });
    }
    return out;
  }, [graveName, view, signedIn]);

  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: reduceMotion ? "auto" : "smooth" });
  }, [lines.length, reduceMotion]);

  return (
    <div
      ref={ref}
      role="log"
      aria-live="polite"
      className="h-[220px] overflow-y-auto rounded-2xl border border-[#1f9d4a] bg-black px-6 py-5 font-mono text-[13px] leading-relaxed text-[#22b34c] shadow-[inset_0_0_40px_rgba(34,179,76,0.08)]">
      {/* Each line types in when it first mounts; lines already shown keep their key and never replay. */}
      {lines.map((line) => {
        return (
          <motion.p
            key={line.key}
            className={COLOUR[line.kind]}
            initial={reduceMotion ? false : { clipPath: "inset(0 100% 0 0)" }}
            animate={{ clipPath: "inset(0 0% 0 0)" }}
            transition={{ duration: Math.min(0.9, 0.012 * line.text.length + 0.15), ease: "linear" }}>
            {PREFIX[line.kind]}
            {line.text}
          </motion.p>
        );
      })}
      <span className="caret-blink inline-block h-[1.1em] w-[0.55em] translate-y-[0.2em] bg-[#22b34c]" aria-hidden />
    </div>
  );
}
