"use client";

import { motion, useAnimate, useReducedMotion } from "motion/react";
import Image from "next/image";
import { useEffect, useRef } from "react";

import graveyardImg from "@/assets/graveyard.webp";
import handImg from "@/assets/hand.webp";
import treeImg from "@/assets/tree.webp";
import { useLaunched } from "@/components/launch";
import { LegalLinks } from "@/components/legal-page";
import { RevenantLogo } from "@/components/revenant-logo";
import { SCENE_PATH, useScene } from "@/components/scene";
import { useSoul, type SoulState } from "@/lib/api/use-soul";
import { startSignIn } from "@/lib/start-sign-in";
import { ensureSound, isSoundRunning, playThunder, playWhoosh } from "@/lib/sound";
import { onHaunt } from "@/lib/haunt";
import { requestStrike } from "@/lib/strike";

const EASE = [0.22, 1, 0.36, 1] as const;

/** How long the candle waits for "who is this?" before it stops waiting and just enters the graveyard. */
export const SOUL_WAIT_MS = 1500;

/** Fades and lifts a block in once the loader has gone. */
function Rise({ delay, children, className }: { delay: number; children: React.ReactNode; className?: string }) {
  const launched = useLaunched();
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 18, filter: "blur(4px)" }}
      animate={launched ? { opacity: 1, y: 0, filter: "blur(0px)" } : undefined}
      exit={{ opacity: 0, y: 28, transition: { duration: 0.45, ease: "easeIn" } }}
      transition={{ delay, duration: 0.8, ease: EASE }}>
      {children}
    </motion.div>
  );
}

/**
 * The hand clawing out of the grave. It struggles up once on launch (push, slip back, push, out)
 * and then stays still; lightning only lights it.
 */
function Hand() {
  const launched = useLaunched();
  const reduceMotion = useReducedMotion();

  return (
    // 165×230 at (640, 265) in the 1440×1024 design.
    <div
      className="absolute top-[25.6%] left-[44.3%] w-[11.8%]"
      // Clip only the bottom edge (the grave), so the lightning glow around the hand isn't boxed in.
      style={{ aspectRatio: "201 / 259", clipPath: "inset(-60% -60% 0 -60%)" }}>
      <motion.div
        className="size-full"
        initial={{ y: "100%" }}
        animate={launched ? { y: reduceMotion ? "0%" : ["100%", "58%", "66%", "24%", "30%", "0%"] } : undefined}
        exit={{ y: "100%", transition: { duration: 0.8, ease: [0.55, 0, 0.75, 0] } }}
        transition={{ delay: 0.5, duration: 2.6, times: [0, 0.22, 0.38, 0.62, 0.74, 1], ease: "easeOut" }}>
        <Image src={handImg} alt="" fill sizes="12vw" priority unoptimized className="scene-hand select-none" draggable={false} />
      </motion.div>
    </div>
  );
}

/** Candlelight inside a pumpkin. Positions are the pumpkin faces in the design. */
function PumpkinGlow({ className, delay }: { className: string; delay: number }) {
  const launched = useLaunched();
  const [scope, animate] = useAnimate();

  // The candles gutter and flare while the witch cackles.
  useEffect(() => {
    return onHaunt((haunt) => {
      if (haunt.type !== "witch" || !scope.current) return;
      animate(scope.current, { scale: [1, 1.35, 1.05, 1.3, 1.1, 1], opacity: [1, 0.6, 1, 0.7, 1, 1] }, { duration: 2.2, ease: "easeInOut" });
    });
  }, [animate, scope]);

  return (
    <motion.div
      className={`pumpkin-glow pointer-events-none absolute aspect-square -translate-1/2 ${className}`}
      initial={{ opacity: 0, scale: 0.6 }}
      animate={launched ? { opacity: 1, scale: 1 } : undefined}
      exit={{ opacity: 0, scale: 0.4, transition: { duration: 0.6 } }}
      transition={{ delay, duration: 1.4, ease: "easeOut" }}
      aria-hidden>
      <div ref={scope} className="size-full">
        <div className="candle-flicker size-full rounded-full bg-[radial-gradient(circle,rgba(255,170,40,0.32),rgba(255,110,0,0.10)_38%,transparent_62%)]" />
      </div>
    </motion.div>
  );
}

/**
 * "Light the Candle": a lightning strike right overhead, a rush of air, and the camera moves into
 * the graveyard (see components/experience.tsx for the shared stage). A signed-out visitor is then
 * carried on to GitHub sign-in under the ember veil; a signed-in one just enters.
 */
function Cta() {
  const { go } = useScene();
  const soul = useSoul();
  const fired = useRef(false);
  // The click handler outlives the render it was made in, so it reads the newest soul state from here.
  const latest = useRef<SoulState>(soul);
  useEffect(() => {
    latest.current = soul;
  }, [soul]);

  /** The soul state once it is known, or whatever it still is after the wait (never blocks the film for long). */
  const settledSoul = (): Promise<SoulState> =>
    new Promise((resolve) => {
      const deadline = Date.now() + SOUL_WAIT_MS;
      const check = () => {
        if (latest.current.status !== "loading" || Date.now() >= deadline) resolve(latest.current);
        else setTimeout(check, 50);
      };
      check();
    });

  const enter = async () => {
    const who = await settledSoul();
    // Camera push first, then off to GitHub. An error or an unknown state never dead-ends: we just enter.
    go("graveyard");
    if (who.status === "signed-out" && !who.error) startSignIn("/graveyard");
  };

  const onClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (fired.current) return;
    fired.current = true;
    // Picture first: the strike and the camera move never wait for the audio to wake up.
    const wasRunning = isSoundRunning();
    requestStrike(1);
    playWhoosh(0);
    setTimeout(enter, 260);
    // If this click is what woke the audio, the thunder for this strike follows a beat later.
    if (!wasRunning) {
      await ensureSound();
      playThunder(1);
      playWhoosh(0);
    }
  };

  return (
    <motion.a
      href={SCENE_PATH.graveyard}
      onClick={onClick}
      whileHover={{ scale: 1.04 }}
      whileTap={{ scale: 0.97 }}
      className="cta-glow inline-flex h-12 items-center rounded-full bg-ember px-7 text-[15px] font-medium tracking-[-0.01em] text-white outline-offset-4 focus-visible:outline-2 focus-visible:outline-ember sm:text-base">
      Light the Candle and Enter the Graveyard
    </motion.a>
  );
}

/**
 * The landing scene. The sky, storm and bats behind it belong to the shared backdrop
 * (components/experience.tsx). When the visitor lights the candle, this scene exits: the copy falls
 * away, the hand sinks back into its grave, the tree pulls back and the camera pushes into the dark,
 * while the logo flies up into the graveyard's top bar.
 */
export function Hero() {
  const launched = useLaunched();

  return (
    <motion.section
      className="hero absolute inset-x-0 top-0 isolate min-h-svh overflow-hidden"
      exit={{ opacity: 0, transition: { delay: 0.55, duration: 0.8, ease: "easeIn" } }}>
      <div className="fog fog-back" aria-hidden />

      {/* Earth below the artwork when the copy runs longer than the scene (phones). */}
      <motion.div
        className="ground-band absolute inset-x-0 bottom-0"
        initial={{ opacity: 0 }}
        animate={launched ? { opacity: 1 } : undefined}
        exit={{ opacity: 0, transition: { duration: 0.9 } }}
        transition={{ duration: 1.2 }}
        aria-hidden
      />

      {/* The 1440×1024 design, always full width. */}
      {/* On exit the camera pushes in: the whole scene grows as it darkens. */}
      <motion.div
        className="stage absolute left-1/2 -translate-x-1/2"
        style={{ transformOrigin: "50% 40%" }}
        exit={{ scale: 1.22, transition: { duration: 1.4, ease: [0.4, 0, 0.2, 1] } }}
        aria-hidden>
        <motion.div
          className="absolute top-0 left-0 w-[37.2%]"
          initial={{ opacity: 0, x: "-18%" }}
          animate={launched ? { opacity: 1, x: "0%" } : undefined}
          exit={{ opacity: 0, x: "-30%", transition: { duration: 1.1, ease: "easeIn" } }}
          transition={{ delay: 0.15, duration: 1.6, ease: EASE }}>
          <Image src={treeImg} alt="" sizes="37vw" priority unoptimized className="scene-tree h-auto w-full select-none" draggable={false} />
        </motion.div>

        <motion.div
          className="absolute top-[15.6%] left-0 w-full"
          initial={{ opacity: 0, y: "12%" }}
          animate={launched ? { opacity: 1, y: "0%" } : undefined}
          exit={{ opacity: 0, y: "18%", transition: { delay: 0.2, duration: 1.1, ease: "easeIn" } }}
          transition={{ duration: 1.4, ease: EASE }}>
          <Image src={graveyardImg} alt="" sizes="100vw" priority unoptimized className="scene-ground h-auto w-full select-none" draggable={false} />
        </motion.div>

        <Hand />
        {/* Loose earth over the hand's base: hides the grave's edge as the hand pushes up through it. */}
        <div className="absolute top-[44.6%] left-[42.6%] h-[5.5%] w-[15%] rounded-[50%] bg-[radial-gradient(ellipse_at_center,#02060d_45%,rgba(2,6,13,0.85)_58%,transparent_72%)]" />

        <PumpkinGlow className="top-[56.5%] left-[7%] w-[17%]" delay={0.9} />
        <PumpkinGlow className="top-[52.5%] left-[86.5%] w-[17%]" delay={1.05} />
      </motion.div>

      <div className="fog fog-front" aria-hidden />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_90%_80%_at_50%_45%,transparent_55%,rgba(1,2,8,0.8))]" aria-hidden />

      {/* Copy */}
      <div className="hero-copy relative z-10 flex flex-col items-center px-4 pb-16 text-center">
        <RevenantLogo className="w-[min(455px,80vw)]" />
        <Rise delay={1.15} className="mt-6 sm:mt-7">
          <p className="font-display text-lg text-white sm:text-xl">A haunted graveyard for abandoned open-source code.</p>
        </Rise>
        <Rise delay={1.3} className="mt-3 max-w-[760px]">
          <p className="font-mono text-sm leading-6 tracking-[0.04em] text-mist sm:text-lg sm:leading-6">
            Every dead repo has unfinished business. Read their epitaphs, finish their quests, and watch them rise.
          </p>
        </Rise>
        <Rise delay={1.5} className="mt-8">
          <Cta />
        </Rise>
        <Rise delay={1.8} className="mt-6">
          <LegalLinks className="font-mono text-[11px] tracking-[0.08em] text-white/40" />
        </Rise>
      </div>

    </motion.section>
  );
}
