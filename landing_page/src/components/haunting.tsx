"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

import { emitHaunt, onHaunt, type Haunt } from "@/lib/haunt";
import { playBats, playGhostMoan, playWitchCackle } from "@/lib/sound";
import { onStrike } from "@/lib/strike";

const rand = (a: number, b: number) => a + Math.random() * (b - a);

type Bat = { size: number; dy: number; wave: number; delay: number; flap: number };
type Flock = { id: number; direction: 1 | -1; top: number; duration: number; bats: Bat[] };

function BatShape({ flap }: { flap: number }) {
  const wing = { animationDuration: `${flap}s` };
  return (
    <svg viewBox="0 0 100 50" className="size-full overflow-visible" aria-hidden>
      <g fill="#03040a" stroke="rgb(140 160 220 / 0.22)" strokeWidth={0.8} strokeLinejoin="round">
        <g className="bat-wing" style={wing}>
          <path d="M54 20C64 10 80 6 96 12C90 16 88 20 90 26C84 22 79 23 76 30C72 25 66 25 62 31C60 26 57 24 54 26Z" />
        </g>
        <g className="bat-wing" style={wing}>
          <path
            transform="translate(100 0) scale(-1 1)"
            d="M54 20C64 10 80 6 96 12C90 16 88 20 90 26C84 22 79 23 76 30C72 25 66 25 62 31C60 26 57 24 54 26Z"
          />
        </g>
        <ellipse cx="50" cy="24" rx="5" ry="9" />
        <path d="M45.5 15 46 7.5 49 12.5H51L54 7.5 54.5 15C54.5 18 52.5 20 50 20 47.5 20 45.5 18 45.5 15Z" />
      </g>
    </svg>
  );
}

/** A flock crossing the sky, the nearer bats bigger and faster to flap. */
function FlockView({ flock }: { flock: Flock }) {
  const from = flock.direction === 1 ? "-12vw" : "112vw";
  const to = flock.direction === 1 ? "112vw" : "-12vw";
  return (
    <>
      {flock.bats.map((bat, i) => (
        <motion.div
          key={i}
          className="pointer-events-none absolute left-0"
          style={{ top: `calc(${flock.top}% + ${bat.dy}px)`, width: bat.size, height: bat.size / 2 }}
          initial={{ x: from, y: 0 }}
          animate={{ x: to, y: [0, -bat.wave, bat.wave * 0.6, -bat.wave * 0.8, 0] }}
          transition={{
            x: { duration: flock.duration, delay: bat.delay, ease: "linear" },
            y: { duration: flock.duration, delay: bat.delay, ease: "easeInOut" },
          }}>
          <BatShape flap={bat.flap} />
        </motion.div>
      ))}
    </>
  );
}

let flockId = 0;

/**
 * Schedules the haunting once the page is showing: every 10–20 seconds a flock of bats crosses the
 * sky, a ghost moans, or a witch cackles somewhere in the dark. A big lightning strike can also
 * scare a flock out of the trees.
 */
export function Haunting({ active }: { active: boolean }) {
  const reduceMotion = useReducedMotion();
  const [flocks, setFlocks] = useState<Flock[]>([]);

  // React to haunts: bats fly (and squeak), the ghost moans, the witch cackles.
  useEffect(() => {
    return onHaunt((haunt) => {
      if (haunt.type === "ghost") playGhostMoan();
      else if (haunt.type === "witch") playWitchCackle();
      else {
        const duration = rand(5.5, 8);
        playBats(haunt.direction, duration);
        if (reduceMotion) return;
        const count = Math.round(rand(3, 7));
        const flock: Flock = {
          id: ++flockId,
          direction: haunt.direction,
          top: rand(6, 30),
          duration,
          bats: Array.from({ length: count }, () => {
            const size = rand(30, 72);
            return { size, dy: rand(-50, 50), wave: rand(15, 45), delay: rand(0, 0.9), flap: rand(0.16, 0.26) * (40 / size) ** 0.3 };
          }),
        };
        setFlocks((f) => [...f, flock]);
        setTimeout(() => setFlocks((f) => f.filter((x) => x.id !== flock.id)), (duration + 1.2) * 1000);
      }
    });
  }, [reduceMotion]);

  // Schedule.
  useEffect(() => {
    if (!active) return;
    let last: Haunt["type"] | null = null;
    let timer: ReturnType<typeof setTimeout>;
    const next = (ms: number) => {
      timer = setTimeout(() => {
        if (!document.hidden) {
          const options = (["bats", "ghost", "witch"] as const).filter((t) => t !== last);
          const type = options[Math.floor(Math.random() * options.length)];
          last = type;
          emitHaunt(type === "bats" ? { type, direction: Math.random() < 0.5 ? 1 : -1 } : { type });
        }
        next(rand(10000, 20000));
      }, ms);
    };
    next(5000);

    const offStrike = onStrike(({ intensity, x }) => {
      if (intensity > 0.8 && Math.random() < 0.45) {
        setTimeout(() => emitHaunt({ type: "bats", direction: x < 0.5 ? 1 : -1 }), 500);
      }
    });

    return () => {
      clearTimeout(timer);
      offStrike();
    };
  }, [active]);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {flocks.map((flock) => (
        <FlockView key={flock.id} flock={flock} />
      ))}
    </div>
  );
}
