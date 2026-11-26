"use client";

import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";

import { playThunder } from "@/lib/sound";
import { emitStrike, setStrikeHandler } from "@/lib/strike";

type Pt = { x: number; y: number };
type Bolt = { pts: Pt[]; width: number; delay: number };

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Midpoint displacement: split every segment and nudge the midpoint sideways, halving the nudge each pass. */
function zigzag(from: Pt, to: Pt, spread: number, passes: number): Pt[] {
  let pts = [from, to];
  let offset = spread;
  for (let p = 0; p < passes; p++) {
    const next: Pt[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const n = rand(-offset, offset);
      next.push({ x: (a.x + b.x) / 2 + (-dy / len) * n, y: (a.y + b.y) / 2 + (dx / len) * n }, b);
    }
    pts = next;
    offset /= 2;
  }
  return pts;
}

function makeStorm(w: number, h: number, xFrac: number, intensity: number): Bolt[] {
  const startX = xFrac * w;
  const endY = h * rand(0.38, 0.55);
  const endX = startX + rand(-0.12, 0.12) * w;
  const main = zigzag({ x: startX + rand(-40, 40), y: -10 }, { x: endX, y: endY }, Math.min(w, h) * 0.12, 7);
  const bolts: Bolt[] = [{ pts: main, width: 1 + intensity * 0.8, delay: 0 }];

  const branches = Math.round(rand(2, 4 + intensity * 2));
  for (let b = 0; b < branches; b++) {
    const idx = Math.floor(rand(main.length * 0.15, main.length * 0.8));
    const origin = main[idx];
    const dir = Math.random() < 0.5 ? -1 : 1;
    const angle = (Math.PI / 2) * rand(0.35, 0.8) * dir; // from straight down
    const length = (endY + 10) * rand(0.12, 0.35);
    const to = { x: origin.x + Math.sin(angle) * length, y: origin.y + Math.cos(angle) * length };
    bolts.push({ pts: zigzag(origin, to, length * 0.2, 5), width: 0.45, delay: (idx / main.length) * 70 });
  }
  return bolts;
}

/** Brightness over time: a hard flash, a dip, a second return stroke, then a slow fade. */
const ENVELOPE: Array<[number, number]> = [
  [0, 0],
  [25, 1],
  [95, 0.28],
  [150, 0.85],
  [700, 0],
];
const DURATION = ENVELOPE[ENVELOPE.length - 1][0];

function envelope(t: number) {
  for (let i = 1; i < ENVELOPE.length; i++) {
    const [t1, v1] = ENVELOPE[i];
    if (t <= t1) {
      const [t0, v0] = ENVELOPE[i - 1];
      return v0 + ((t - t0) / (t1 - t0)) * (v1 - v0);
    }
  }
  return 0;
}

/**
 * The storm. Draws forked lightning on a canvas behind the graveyard, lights up the sky behind it,
 * sets `--flash` (0..1) on <html> for anything else that wants to glow, and announces each strike
 * so the scene and the thunder can react.
 *
 * Flashes stay at two peaks per strike, seconds apart, to keep well inside photosensitivity limits.
 * With reduced motion on there are no flashes at all; a requested strike only rumbles.
 */
export function Lightning({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const skyRef = useRef<HTMLDivElement>(null);
  const frontRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    const sky = skyRef.current;
    const front = frontRef.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g || !sky || !front) return;

    const root = document.documentElement;
    let w = 0;
    let h = 0;
    let dpr = 1;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = rect.width;
      h = rect.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    let bolts: Bolt[] = [];
    let start = 0;
    let peak = 1;
    let raf = 0;

    const drawPath = (bolt: Bolt, t: number) => {
      // The leader races down in the first ~60ms, then the whole channel is lit.
      const grow = Math.min(1, Math.max(0, (t - bolt.delay) / 60));
      const count = Math.max(2, Math.floor(bolt.pts.length * grow));
      g.beginPath();
      g.moveTo(bolt.pts[0].x, bolt.pts[0].y);
      for (let i = 1; i < count; i++) g.lineTo(bolt.pts[i].x, bolt.pts[i].y);
      return grow > 0;
    };

    const frame = (now: number) => {
      const t = now - start;
      const a = t >= DURATION ? 0 : envelope(t) * peak;

      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      if (a > 0.01) {
        g.globalCompositeOperation = "lighter";
        g.lineCap = "round";
        g.lineJoin = "round";
        for (const bolt of bolts) {
          if (!drawPath(bolt, t)) continue;
          g.shadowColor = `rgba(130,170,255,${a})`;
          g.shadowBlur = 28;
          g.strokeStyle = `rgba(120,160,255,${a * 0.45})`;
          g.lineWidth = 7 * bolt.width;
          g.stroke();
          g.shadowBlur = 8;
          g.strokeStyle = `rgba(240,246,255,${a})`;
          g.lineWidth = 2 * bolt.width;
          g.stroke();
        }
        g.shadowBlur = 0;
      }

      sky.style.opacity = String(a * 0.75);
      front.style.opacity = String(a * 0.06);
      root.style.setProperty("--flash", a.toFixed(3));

      if (t < DURATION) raf = requestAnimationFrame(frame);
      else root.style.setProperty("--flash", "0");
    };

    const strike = (intensity: number) => {
      const x = rand(0.1, 0.9);
      emitStrike({ intensity, x });
      playThunder(intensity);
      if (reduceMotion) return;

      peak = 0.55 + intensity * 0.45;
      bolts = makeStorm(w, h, x, intensity);
      sky.style.background = `radial-gradient(ellipse 55% 70% at ${x * 100}% 0%, rgba(150,180,255,0.55), rgba(70,95,170,0.25) 45%, transparent 80%)`;
      cancelAnimationFrame(raf);
      start = performance.now();
      raf = requestAnimationFrame(frame);
    };

    setStrikeHandler(strike);

    let timer: ReturnType<typeof setTimeout> | undefined;
    if (active && !reduceMotion) {
      const schedule = (ms: number) => {
        timer = setTimeout(() => {
          if (!document.hidden) strike(rand(0.25, 1));
          schedule(rand(5500, 12500));
        }, ms);
      };
      // The opening strike lands just as the logo finishes rising.
      timer = setTimeout(() => {
        strike(1);
        schedule(rand(6000, 10000));
      }, 1500);
    }

    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      ro.disconnect();
      setStrikeHandler(null);
      root.style.setProperty("--flash", "0");
    };
  }, [active, reduceMotion]);

  return (
    <>
      <div ref={skyRef} className="pointer-events-none absolute inset-0 opacity-0" aria-hidden />
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 size-full" aria-hidden />
      {/* A faint wash over everything, so the flash reaches the foreground too. */}
      <div ref={frontRef} className="pointer-events-none fixed inset-0 z-40 bg-[#dbe6ff] opacity-0" aria-hidden />
    </>
  );
}
