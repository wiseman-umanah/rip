"use client";

import { useEffect } from "react";

import { cn } from "@/lib/cn";
import { armSoundOnFirstGesture, toggleSound, useSoundState } from "@/lib/sound";

/**
 * Icon-only sound switch for the bottom-right corner. Sound is on by default; while the browser is
 * still waiting for a first click before it allows audio, the button pulses.
 */
export function SoundToggle() {
  const state = useSoundState();
  const on = state !== "off";

  useEffect(() => armSoundOnFirstGesture(), []);

  return (
    <button
      type="button"
      onClick={toggleSound}
      aria-pressed={on}
      aria-label={on ? "Mute the graveyard" : "Unmute the graveyard"}
      title={state === "waiting" ? "Click anywhere to hear the graveyard" : on ? "Sound on" : "Sound off"}
      className={cn(
        "flex size-11 items-center justify-center rounded-full border backdrop-blur-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember",
        on ? "border-white/15 bg-white/5 text-white/80 hover:text-white" : "border-white/10 bg-white/[0.03] text-white/40 hover:text-white/70",
        state === "waiting" && "sound-waiting",
      )}>
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M11 5 6 9H3v6h3l5 4V5Z" fill="currentColor" stroke="none" />
        {on ? (
          <>
            <path d="M15.5 8.5a5 5 0 0 1 0 7" />
            <path d="M18.5 5.5a9 9 0 0 1 0 13" />
          </>
        ) : (
          <path d="m16 9 5 6m0-6-5 6" />
        )}
      </svg>
    </button>
  );
}
