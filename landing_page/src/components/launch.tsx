"use client";

import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { createContext, use, useEffect, useState, type ReactNode } from "react";

import { Ghost } from "@/components/ghost";
import { loadImage } from "@/lib/assets";
import { prefetchFirstPage } from "@/lib/graves-store";
import { startLoaderAmbience, useSoundState } from "@/lib/sound";
/** Long enough for the ghost to drift once and the counter to read; short enough not to annoy. */
const MIN_MS = 1800;
/** Never hold the page back longer than this, even on a slow connection. */
const MAX_MS = 9000;

const LaunchContext = createContext(false);

/** True once the loading screen has gone and the page is playing its entrance. */
export function useLaunched() {
  return use(LaunchContext);
}

function Splash({ progress }: { progress: number }) {
  const reduceMotion = useReducedMotion();
  const shown = useMotionValue(0);
  const percent = useTransform(shown, (v) => `${Math.round(v).toString().padStart(3, "0")}%`);
  const width = useTransform(shown, (v) => `${v}%`);
  const sound = useSoundState();

  // Heartbeat and drone while we wait. Only audible if the browser already allows audio
  // (the visitor clicked during loading); it fades out as the curtain lifts.
  useEffect(() => {
    if (sound === "on") return startLoaderAmbience();
  }, [sound]);

  useEffect(() => {
    const controls = animate(shown, progress * 100, { duration: 0.6, ease: "easeOut" });
    return () => controls.stop();
  }, [progress, shown]);

  return (
    <motion.div
      role="progressbar"
      aria-label="Summoning Revenant"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      className="fixed inset-0 z-100 flex flex-col items-center justify-center overflow-hidden bg-night"
      exit={{ opacity: 0, transition: { duration: 0.8, delay: 0.35, ease: "easeOut" } }}>
      {/* Faint storm in the distance while we wait. */}
      {!reduceMotion && <div className="splash-flicker pointer-events-none absolute inset-0" aria-hidden />}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_50%_40%_at_50%_45%,rgba(255,190,60,0.10),transparent_70%)]" />

      <motion.div
        animate={reduceMotion ? undefined : { y: [0, -14, 0] }}
        transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        className="relative">
        <div
          className="absolute -inset-10 rounded-full bg-[radial-gradient(circle,rgba(255,196,60,0.28),transparent_65%)] blur-xl"
          aria-hidden
        />
        <motion.div layoutId="revenant-ghost" transition={{ duration: 1.1, ease: [0.65, 0, 0.35, 1] }} className="w-[104px] sm:w-[120px]">
          <Ghost className="w-full drop-shadow-[0_0_24px_rgba(255,196,60,0.45)]" />
        </motion.div>
      </motion.div>

      <motion.div exit={{ opacity: 0, y: 8, transition: { duration: 0.3 } }} className="relative mt-10 flex flex-col items-center">
        <p className="font-display text-xl text-white/90 sm:text-2xl">Summoning the restless…</p>
        <div className="mt-5 h-px w-56 overflow-hidden rounded-full bg-white/10">
          <motion.div className="h-full bg-ember shadow-[0_0_12px_2px_rgba(255,137,4,0.7)]" style={{ width }} />
        </div>
        <motion.p className="mt-3 font-mono text-xs tracking-[0.3em] text-white/50 tabular-nums">{percent}</motion.p>
        <p className={`mt-6 font-mono text-[11px] tracking-[0.2em] text-white/35 uppercase transition-opacity duration-500 ${sound === "waiting" ? "opacity-100" : "opacity-0"}`}>
          Tap anywhere to hear the dead
        </p>
      </motion.div>
    </motion.div>
  );
}

/** Set once the loader has run, so moving between scenes never shows it again. */
let launchedOnce = false;

/**
 * Shows the ghost loader until `assets` (everything the first screen paints) and the fonts are
 * ready, then fades it away so the page can play its entrance. On a direct graveyard visit
 * (`waitForGraves`) the first page of graves is awaited too; if it fails or is late, the cap lifts
 * the curtain and the scene shows its own loading or error state.
 */
export function LaunchProvider({ assets, waitForGraves = false, children }: { assets: string[]; waitForGraves?: boolean; children: ReactNode }) {
  const [launched, setLaunched] = useState(launchedOnce);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (launchedOnce) return;
    let done = false;
    let loaded = 0;
    const total = assets.length + 1 + (waitForGraves ? 1 : 0);
    const tick = () => {
      loaded += 1;
      if (!done) setProgress(loaded / total);
    };

    const finish = () => {
      if (done) return;
      done = true;
      setProgress(1);
      // Let the counter reach 100% before the curtain lifts.
      setTimeout(() => {
        launchedOnce = true;
        setLaunched(true);
        document.documentElement.removeAttribute("data-loading");
      }, 450);
    };

    const parts = [...assets.map((src) => loadImage(src).then(tick)), document.fonts.ready.then(tick)];
    // The store never rejects its first-page promise, but a failure must never hold the curtain.
    if (waitForGraves) parts.push(prefetchFirstPage().then(tick, tick));
    const work = Promise.all(parts);
    const minWait = new Promise((resolve) => setTimeout(resolve, MIN_MS));
    Promise.all([work, minWait]).then(finish);
    const cap = setTimeout(finish, MAX_MS);
    return () => {
      done = true;
      clearTimeout(cap);
    };
  }, [assets, waitForGraves]);

  return (
    <LaunchContext value={launched}>
      <AnimatePresence>{launched ? null : <Splash key="splash" progress={progress} />}</AnimatePresence>
      {children}
    </LaunchContext>
  );
}
