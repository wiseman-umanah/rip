"use client";

import { motion } from "motion/react";
import { useState } from "react";

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Jag offsets (in % of the panel width) for the broken edge, top to bottom. */
function makeJags(n: number) {
  return Array.from({ length: n }, (_, i) => (i === 0 || i === n - 1 ? rand(0, 2) : rand(1.5, 7)));
}

/** The panel's clip-path at a given edge position, with the jagged left edge (`jagScale` 0 = straight). */
function edgePolygon(jags: number[], x: number, jagScale: number) {
  const n = jags.length;
  const left = jags
    .map((j, i) => {
      const y = 100 - (i / (n - 1)) * 100;
      return `${Math.min(100, x + j * jagScale).toFixed(2)}% ${y.toFixed(2)}%`;
    })
    .join(", ");
  return `polygon(100% 0%, 100% 100%, ${left})`;
}

/** The same edge as an SVG path in a 0..100 box, for the glowing seam that rides along it. */
function edgePath(jags: number[], x: number, jagScale: number) {
  const n = jags.length;
  return jags
    .map((j, i) => `${i ? "L" : "M"} ${Math.min(100, x + j * jagScale).toFixed(2)} ${(100 - (i / (n - 1)) * 100).toFixed(2)}`)
    .join(" ");
}

/** A branching crack from a point on the right wall, in a 0..100 box. */
function crackPath(x: number, y: number) {
  let d = `M ${x} ${y}`;
  let cx = x;
  let cy = y;
  const steps = Math.round(rand(5, 9));
  for (let i = 0; i < steps; i++) {
    cx -= rand(2, 7);
    cy += rand(-9, 9);
    d += ` L ${cx.toFixed(1)} ${cy.toFixed(1)}`;
  }
  return d;
}

export type Breach = ReturnType<typeof makeBreach>;

/** Everything random about one breach, made once per opening so re-renders don't reshuffle it. */
export function makeBreach() {
  const jags = makeJags(13);
  const cracks = Array.from({ length: 9 }, () => crackPath(rand(88, 100), rand(5, 95)));
  const shards = Array.from({ length: 18 }, () => ({
    top: rand(4, 96),
    size: rand(6, 18),
    dx: -rand(60, 260),
    up: -rand(10, 70),
    fall: rand(160, 420),
    spin: rand(-540, 540),
    delay: rand(0, 0.25),
    shape: `polygon(${rand(0, 30)}% 0%, 100% ${rand(0, 40)}%, ${rand(60, 100)}% 100%, 0% ${rand(50, 90)}%)`,
  }));
  return { jags, cracks, shards };
}

/** Clip-path keyframes for the panel: closed against the right wall → a jagged hole → open → clean. */
export function breachClip(b: Breach) {
  return {
    open: [edgePolygon(b.jags, 100, 0), edgePolygon(b.jags, 55, 1.6), edgePolygon(b.jags, 0, 1), edgePolygon(b.jags, 0, 0)],
    close: [edgePolygon(b.jags, 0, 0), edgePolygon(b.jags, 0, 1), edgePolygon(b.jags, 100, 0)],
  };
}

export const BREACH_AT = 0.45; // seconds: when the wall gives way
export const BREACH_DURATION = 0.95;

/**
 * The wall effects around the panel: glowing cracks spreading across the right of the screen before
 * it breaks, a seam of ember light riding the broken edge as it opens, a puff of dust, and shards of
 * stone thrown out into the room.
 */
export function WallBreach({ breach }: { breach: Breach }) {
  const [seam] = useState(() => ({
    d: [edgePath(breach.jags, 100, 0), edgePath(breach.jags, 55, 1.6), edgePath(breach.jags, 0, 1), edgePath(breach.jags, 0, 0)],
  }));

  return (
    <>
      {/* Cracks spreading across the wall before it breaks. */}
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {breach.cracks.map((d, i) => (
          <motion.path
            key={i}
            d={d}
            fill="none"
            stroke="#ffb35a"
            strokeWidth={1.6}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            style={{ filter: "drop-shadow(0 0 4px rgba(255,140,40,0.9))" }}
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: [0, 1, 1], opacity: [1, 1, 0] }}
            transition={{ duration: BREACH_AT + 0.35, times: [0, 0.6, 1], delay: i * 0.03, ease: "easeOut" }}
          />
        ))}
        {/* The seam of light along the broken edge. */}
        <motion.path
          fill="none"
          stroke="#ffcf8a"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          style={{ filter: "drop-shadow(0 0 6px rgba(255,150,40,0.95))" }}
          initial={{ d: seam.d[0], opacity: 0 }}
          animate={{ d: seam.d, opacity: [0, 1, 1, 0] }}
          transition={{ delay: BREACH_AT, duration: BREACH_DURATION, times: [0, 0.35, 0.75, 1], ease: [0.3, 0, 0.2, 1] }}
        />
      </svg>

      {/* Dust blown off the edge. */}
      <motion.div
        className="pointer-events-none absolute inset-y-0 left-0 w-56 -translate-x-1/2 bg-[radial-gradient(ellipse_at_center,rgba(200,190,220,0.35),transparent_65%)] blur-xl"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 0.8, 0] }}
        transition={{ delay: BREACH_AT + 0.45, duration: 1.4 }}
        aria-hidden
      />

      {/* Shards of the wall. */}
      {breach.shards.map((s, i) => (
        <motion.span
          key={i}
          className="pointer-events-none absolute left-0 block bg-[linear-gradient(135deg,#3a4170,#161a34)]"
          style={{ top: `${s.top}%`, width: s.size, height: s.size, clipPath: s.shape }}
          initial={{ opacity: 0, x: 0, y: 0, rotate: 0 }}
          animate={{ opacity: [0, 1, 1, 0], x: [0, s.dx * 0.6, s.dx], y: [0, s.up, s.fall], rotate: s.spin }}
          transition={{ delay: BREACH_AT + 0.5 + s.delay, duration: 1.3, times: [0, 0.1, 0.7, 1], ease: "easeOut" }}
          aria-hidden
        />
      ))}
    </>
  );
}
