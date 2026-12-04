"use client";

import { motion } from "motion/react";

import { RISING_XP_FORK, RISING_XP_MERGED } from "../../../shared/quest-xp";
import type { QuestsView } from "@/lib/api/quests";
import { cn } from "@/lib/cn";

function Lock() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0 text-[#5b67a8]" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
      <circle cx="12" cy="15.5" r="1.3" fill="currentColor" />
    </svg>
  );
}

const card = "mt-4 flex items-center gap-5 rounded-xl border px-6 py-5 sm:px-9";
const link = "font-mono text-sm underline underline-offset-4";

/**
 * "Ship it", straight from the server's ship state: locked until the soul's claimed quests are verified,
 * then a link to open the pull request on GitHub, then waiting for the maintainers, then risen. There is
 * no button that merges anything: Revenant never writes to GitHub.
 */
export function ShipCard({ view, graveName, signedIn }: { view: QuestsView; graveName: string; signedIn: boolean }) {
  const claims = (view.claims ?? []).filter((c) => c.status !== "abandoned");
  const verified = claims.filter((c) => c.status === "verified").length;
  const state = view.shipState ?? "locked";

  if (!signedIn) {
    return (
      <div className={cn(card, "border-[#2b3670] bg-[#1a2350]")}>
        <Lock />
        <span className="flex-1 font-mono text-sm text-[#5b67a8]">Sign in and take a quest to raise this grave.</span>
      </div>
    );
  }

  switch (state) {
    case "merged":
    case "fork_risen":
      return (
        <motion.div
          className={cn(card, "border-[#2f7a4a] bg-[#0f2a22] font-mono text-sm text-[#34c768]")}
          initial={{ scale: 0.96, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}>
          <span className="flex-1">
            {state === "merged" ? (
              <>
                ✓ Merged{view.rising?.pullRequest ? ` (#${view.rising.pullRequest.number})` : ""}. {graveName} has risen.
              </>
            ) : (
              <>✓ Your fork lives on. {graveName} has risen, with no one left to merge.</>
            )}
          </span>
          <span>+{state === "merged" ? RISING_XP_MERGED : RISING_XP_FORK}xp</span>
        </motion.div>
      );
    case "waiting":
      return (
        <div className={cn(card, "border-ember/50 bg-[#1f1d3f]")}>
          <span className="candle-flicker block size-2.5 shrink-0 rounded-full bg-ember shadow-[0_0_8px_rgba(255,137,4,0.8)]" aria-hidden />
          <span className="flex-1 font-mono text-sm text-white/80">Waiting for the maintainers to merge.</span>
          {view.pullRequest && (
            <a href={view.pullRequest.url} target="_blank" rel="noopener noreferrer" className={cn(link, "text-ember")}>
              #{view.pullRequest.number}
            </a>
          )}
        </div>
      );
    case "ready":
      return (
        <div className="mt-4">
          {view.compareUrl ? (
            <a
              href={view.compareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="cta-glow flex w-full items-center justify-center gap-3 rounded-xl bg-ember px-6 py-5 font-mono text-[15px] font-medium text-white">
              Open a pull request — raise the dead
            </a>
          ) : (
            <p className="font-mono text-sm text-white/60">Every quest is verified. Open a pull request from {view.branch} on GitHub.</p>
          )}
          <p className="mt-3 text-[13px] text-white/45">
            When it&apos;s merged, the grave rises. If no one is left to merge, tag a release on your fork and it rises anyway.
          </p>
        </div>
      );
    default:
      return (
        <div className={cn(card, "border-[#2b3670] bg-[#1a2350]")}>
          <Lock />
          <span className="flex-1 font-mono text-sm text-[#5b67a8]">
            {claims.length === 0 ? "Take a quest to begin." : "Finish your quests to unlock push & merge"}
          </span>
          {claims.length > 0 && (
            <span className="font-mono text-sm text-white">
              {verified}/{claims.length}
            </span>
          )}
        </div>
      );
  }
}
