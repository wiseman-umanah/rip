"use client";

import {
  AnimatePresence,
  motion,
  useAnimate,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";
import Image from "next/image";
import { useRef, useState } from "react";

import candleImg from "@/assets/candle.webp";
import tombstone1Img from "@/assets/tombstone1.webp";
import tombstone2Img from "@/assets/tombstone2.webp";
import { cn } from "@/lib/cn";
import { SPIRIT_STYLE, languageStyle, spiritFor, type Grave } from "@/lib/repos";
import { playGraveRumble } from "@/lib/sound";

const EASE = [0.22, 1, 0.36, 1] as const;

/** A candle flame's glow, sitting on the wick of the candle artwork. */
function Flame({ className, flare }: { className: string; flare: boolean }) {
  return (
    <motion.span
      className={cn("pointer-events-none absolute -translate-1/2 rounded-full", className)}
      animate={{ scale: flare ? 2.4 : 1, opacity: flare ? 1 : 0.85 }}
      transition={{ duration: flare ? 0.2 : 0.8 }}
      aria-hidden>
      <span className="candle-flicker block size-full rounded-full bg-[radial-gradient(circle,rgba(255,214,120,0.95),rgba(255,140,30,0.45)_35%,transparent_70%)]" />
    </motion.span>
  );
}

/** The headstone, with its candle. The cracked stone has its own candle in the artwork. */
function Headstone({ stone, flare }: { stone: Grave["stone"]; flare: boolean }) {
  if (stone === "cracked") {
    return (
      <div className="relative h-[96px] w-[160px]">
        <Image src={tombstone1Img} alt="" fill sizes="160px" unoptimized className="object-contain object-bottom select-none" draggable={false} />
        <Flame className="top-[53%] left-[87.5%] size-6" flare={flare} />
      </div>
    );
  }
  return (
    <div className="relative h-[96px] w-[122px]">
      <Image src={tombstone2Img} alt="" fill sizes="122px" unoptimized className="object-contain object-bottom select-none" draggable={false} />
      {/* Candle on the left shoulder of the stone, as in the design. */}
      <div className="absolute top-[-8%] left-[12%] w-[15%]">
        <Image src={candleImg} alt="" sizes="20px" unoptimized className="h-auto w-full select-none" draggable={false} />
        <Flame className="top-[6%] left-[52%] size-6" flare={flare} />
      </div>
    </div>
  );
}

/**
 * One grave in The Public Graveyard. It tilts toward the cursor with a candle-coloured light that
 * follows the mouse, its rim catches the lightning, and "Open Grave" shakes the stone loose and lets
 * a spirit out, just before the wall cracks open on the grave's side panel.
 */
export function GraveCard({ grave, risen, delay, onOpen }: { grave: Grave; risen: boolean; delay: number; onOpen: () => void }) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const [stoneScope, animateStone] = useAnimate();
  const [opening, setOpening] = useState(false);
  const [spirits, setSpirits] = useState<number[]>([]);

  // Tilt toward the cursor.
  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  const rotateY = useSpring(useTransform(px, [0, 1], [-7, 7]), { stiffness: 180, damping: 18 });
  const rotateX = useSpring(useTransform(py, [0, 1], [6, -6]), { stiffness: 180, damping: 18 });
  const glowX = useTransform(px, (v) => `${v * 100}%`);
  const glowY = useTransform(py, (v) => `${v * 100}%`);
  const glow = useMotionTemplate`radial-gradient(260px circle at ${glowX} ${glowY}, rgba(255,150,40,0.13), transparent 65%)`;

  const onMove = (e: React.PointerEvent) => {
    if (reduceMotion || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    px.set((e.clientX - r.left) / r.width);
    py.set((e.clientY - r.top) / r.height);
  };
  const onLeave = () => {
    px.set(0.5);
    py.set(0.5);
  };

  const open = () => {
    if (opening) return;
    setOpening(true);
    playGraveRumble();
    // The stone judders first; then the wall to the right cracks open (components/grave-panel).
    setTimeout(onOpen, 420);
    setSpirits((s) => [...s, Date.now()]);
    if (!reduceMotion && stoneScope.current) {
      // The slab judders, lifts and slides as something pushes from beneath, then settles back.
      animateStone(
        stoneScope.current,
        {
          x: [0, -4, 5, -6, 4, 10, 10, 0],
          y: [0, -2, 1, -3, 0, -10, -10, 0],
          rotate: [0, -2, 2, -3, 2, 7, 7, 0],
        },
        { duration: 1.8, times: [0, 0.08, 0.16, 0.24, 0.32, 0.45, 0.8, 1], ease: "easeInOut" },
      );
    }
    setTimeout(() => setOpening(false), 1900);
  };

  const spirit = SPIRIT_STYLE[spiritFor(grave, risen)];

  return (
    // Rises out of the ground, tipping up toward the viewer.
    <motion.div
      className="h-full"
      style={{ transformPerspective: 900, transformOrigin: "50% 100%" }}
      initial={{ opacity: 0, y: 110, rotateX: -38 }}
      animate={{ opacity: 1, y: 0, rotateX: 0 }}
      transition={{ delay, duration: 1.1, ease: EASE }}>
    <motion.article
      ref={ref}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      style={{ rotateX, rotateY, transformPerspective: 900 }}
      className="grave-card group relative flex h-full flex-col overflow-hidden rounded-[28px] bg-[#0a0c20] px-4 pt-4 pb-4 transition-shadow duration-500">
      {/* Candle light that follows the cursor. */}
      <motion.div
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-500 group-hover:opacity-100"
        style={{ background: glow }}
        aria-hidden
      />

      <span className={cn("absolute top-4 right-4 max-w-[45%] truncate rounded-full border px-3 py-0.5 font-mono text-xs", languageStyle(grave.language))}>
        {grave.language}
      </span>

      <div className="relative mt-5 flex h-[104px] items-end justify-center">
        <div ref={stoneScope} className="origin-bottom transition-transform duration-500 group-hover:-translate-y-1">
          <Headstone stone={grave.stone} flare={opening} />
        </div>
        {/* Spirits let out by "Open Grave". */}
        <AnimatePresence>
          {spirits.map((id) => (
            <motion.span
              key={id}
              className="pointer-events-none absolute bottom-6 left-1/2 h-16 w-10 -translate-x-1/2 rounded-[50%_50%_40%_40%] bg-[radial-gradient(ellipse_at_50%_35%,rgba(235,240,255,0.9),rgba(170,190,255,0.35)_45%,transparent_70%)] blur-[3px]"
              initial={{ opacity: 0, y: 10, scaleY: 0.4 }}
              animate={{ opacity: [0, 0.95, 0.8, 0], y: [10, -30, -70, -120], scaleY: [0.4, 1.2, 1.4, 1.8], x: [0, 6, -8, 4] }}
              transition={{ duration: 2.2, ease: "easeOut", delay: 0.5 }}
              onAnimationComplete={() => setSpirits((s) => s.filter((x) => x !== id))}
              aria-hidden
            />
          ))}
        </AnimatePresence>
      </div>

      <h3 className="mt-3 text-center font-mono text-[17px] font-medium tracking-tight text-white [-webkit-text-stroke:0.5px_currentColor]">
        {grave.name}
      </h3>
      <p className="mt-2 text-center text-[15px] leading-[1.25] text-[#a9adbb]">
        Here lies <span className="text-white">{grave.name}</span>. Born {grave.born}. Died of {grave.causeOfDeath}.
      </p>

      <div className="mt-auto pt-3">
        <div className="border-t border-dashed border-white/10" />
        <div className="mt-4 flex items-center justify-between">
          <span className={cn("rounded-full px-4 py-1.5 font-mono text-xs", spirit.className)}>{spirit.label}</span>
          <span className="font-mono text-sm text-white/90">{grave.score}/100</span>
        </div>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[#23263a]">
          <motion.div
            className="h-full rounded-full bg-ember shadow-[0_0_10px_rgba(255,137,4,0.6)]"
            initial={{ width: 0 }}
            animate={{ width: `${grave.score}%` }}
            transition={{ delay: delay + 0.6, duration: 1.2, ease: EASE }}
          />
        </div>
        <motion.button
          type="button"
          onClick={open}
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.97 }}
          className="mt-4 h-11 w-full rounded-full bg-ember text-[15px] font-medium text-white shadow-[0_8px_24px_-10px_rgba(255,137,4,0.9)] outline-offset-2 focus-visible:outline-2 focus-visible:outline-ember">
          {opening ? "The dead stir…" : risen ? "Visit Grave" : "Open Grave"}
        </motion.button>
      </div>
    </motion.article>
    </motion.div>
  );
}
