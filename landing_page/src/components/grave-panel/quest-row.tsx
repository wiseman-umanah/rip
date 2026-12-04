"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import type { Claim, Quest } from "../../../shared/quests";
import { cn } from "@/lib/cn";

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * One quest. Its state comes from the server: unclaimed, being claimed, in progress, or verified. There is
 * no checkbox and nothing to tick: a quest becomes verified only when the server has checked GitHub.
 * `celebrate` is set only when the quest turned verified while the soul was watching.
 */
export function QuestRow({
  quest,
  claim,
  signedIn,
  busy,
  error,
  celebrate,
  delay,
  onClaim,
  onRest,
}: {
  quest: Quest;
  claim: Claim | null;
  signedIn: boolean;
  busy: boolean;
  error: string | null;
  celebrate: boolean;
  delay: number;
  onClaim: () => void;
  onRest: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const status = claim && claim.status !== "abandoned" ? claim.status : "unclaimed";
  const verified = status === "verified";
  const inProgress = status === "in_progress";

  return (
    <motion.div
      className={cn(
        "relative rounded-xl border px-5 py-4 transition-colors sm:px-9",
        verified ? "border-[#2f7a4a] bg-[#0f2a22]" : inProgress ? "border-ember/50 bg-[#1f1d3f]" : "border-[#2b3670] bg-[#1a2350]",
      )}
      initial={reduceMotion ? false : { opacity: 0, x: 40 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay, duration: 0.6, ease: EASE }}>
      <div className="flex items-center gap-6">
        <span
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-md border transition-colors",
            verified ? "border-[#34c768] bg-[#34c768] text-[#05071a]" : inProgress ? "border-ember text-ember" : "border-[#4b5bb0] text-[#4b5bb0]",
          )}
          aria-hidden>
          {verified ? (
            <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
              <motion.path
                d="M4.5 10.5l3.5 3.5 7.5-8"
                initial={celebrate && !reduceMotion ? { pathLength: 0 } : false}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.35 }}
              />
            </svg>
          ) : inProgress ? (
            <span className="candle-flicker block size-2.5 rounded-full bg-ember shadow-[0_0_8px_rgba(255,137,4,0.8)]" />
          ) : (
            <span className="block size-1.5 rounded-full bg-current" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block font-mono text-sm font-medium [-webkit-text-stroke:0.3px_currentColor]",
              verified ? "text-white/60 line-through decoration-[#34c768]" : "text-white",
            )}>
            {quest.title}
          </span>
          <span className="mt-0.5 block font-mono text-[11px]">
            {quest.file && <span className="text-[#22b34c]">{quest.file}</span>}
            <span className="text-[#5b67a8]">
              {quest.file ? " · " : ""}$ {quest.command}
            </span>
          </span>
          <span className="mt-1.5 block text-[13px] leading-snug text-white/55">{quest.summary}</span>
          {quest.diggers > 0 && !verified && (
            <span className="mt-1.5 block font-mono text-[11px] text-[#8fa3e8]">
              {quest.diggers} other soul{quest.diggers === 1 ? " is" : "s are"} digging here
            </span>
          )}
        </span>
        <span className={cn("shrink-0 font-mono text-sm font-medium", verified ? "text-[#34c768]" : "text-ember")}>+{quest.xp}xp</span>
      </div>

      {!verified && (
        <div className="mt-3 flex flex-wrap items-center gap-3 pl-14">
          {status === "unclaimed" && (
            <button
              type="button"
              onClick={onClaim}
              disabled={busy}
              className="rounded-full border border-ember px-4 py-1.5 font-mono text-xs text-ember transition-colors outline-offset-2 hover:bg-ember/10 focus-visible:outline-2 focus-visible:outline-ember disabled:opacity-50">
              {busy ? "Lighting a candle…" : signedIn ? "Start quest" : "Sign in to start"}
            </button>
          )}
          {inProgress && (
            <>
              <span className="font-mono text-xs text-ember">In progress</span>
              <button
                type="button"
                onClick={onRest}
                disabled={busy}
                className="font-mono text-xs text-white/40 underline-offset-4 transition-colors hover:text-white/70 hover:underline disabled:opacity-50">
                {busy ? "…" : "Let it rest"}
              </button>
            </>
          )}
          {error && (
            <span role="alert" className="font-mono text-xs text-[#ff7a6b]">
              {error}
            </span>
          )}
        </div>
      )}

      {/* "+24xp" floats up out of the row when the quest turns verified while you watch. */}
      <AnimatePresence>
        {celebrate && !reduceMotion && (
          <motion.span
            key="pop"
            className="pointer-events-none absolute top-4 right-8 font-mono text-sm font-medium text-ember"
            initial={{ opacity: 1, y: 0 }}
            animate={{ opacity: 0, y: -46 }}
            transition={{ duration: 1.1, ease: "easeOut" }}
            aria-hidden>
            +{quest.xp}xp
          </motion.span>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
