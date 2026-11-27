"use client";

import { animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion } from "motion/react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";

import webImg from "@/assets/web.webp";
import { cn } from "@/lib/cn";

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A spider seen from above, facing up (−y). Legs are split into two alternating sets that scuttle
 * while the parent has `data-walking`.
 */
export function SpiderShape({ size, className }: { size: number; className?: string }) {
  const leg = (d: string) => <path d={d} />;
  return (
    <svg viewBox="-20 -20 40 40" width={size} height={size} className={cn("overflow-visible", className)} aria-hidden>
      <g stroke="#9aa0b8" strokeWidth={1.1} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <g className="spider-legs-a">
          {leg("M-2.5 -5Q-8 -13 -10 -18")}
          {leg("M3 -3.5Q11 -8 15 -9")}
          {leg("M-3 -2Q-11 0 -15 4")}
          {leg("M3 -1Q9 7 12 14")}
        </g>
        <g className="spider-legs-b">
          {leg("M2.5 -5Q8 -13 10 -18")}
          {leg("M-3 -3.5Q-11 -8 -15 -9")}
          {leg("M3 -2Q11 0 15 4")}
          {leg("M-3 -1Q-9 7 -12 14")}
        </g>
      </g>
      <ellipse cx="0" cy="6" rx="5.5" ry="7.5" fill="#14141e" stroke="rgb(200 210 255 / 0.35)" strokeWidth={0.6} />
      <path d="M-1.6 3.5h3.2L0 6.5l1.6 3h-3.2L0 6.5Z" fill="#b3261e" />
      <ellipse cx="0" cy="-3.5" rx="3.6" ry="3.8" fill="#1c1c28" stroke="rgb(200 210 255 / 0.35)" strokeWidth={0.6} />
      <circle cx="-1.2" cy="-6.1" r="0.75" fill="#ff3b2f" />
      <circle cx="1.2" cy="-6.1" r="0.75" fill="#ff3b2f" />
    </svg>
  );
}

/** Places on the web's threads (fractions of the web artwork) where the spider likes to work. */
const WEB_POINTS: Array<[number, number]> = [
  [0.53, 0.42],
  [0.62, 0.36],
  [0.6, 0.55],
  [0.46, 0.5],
  [0.7, 0.28],
  [0.42, 0.34],
  [0.55, 0.62],
];
const ANCHOR_X = 0.55;
const REST_Y = 0.42;

/**
 * The web in the top-right corner, drawn open from the corner, and its keeper: a spider that lowers
 * itself on a thread, then goes about its work — walking the threads, pausing, now and then climbing
 * back up and dropping again.
 */
export function Web({ delay }: { delay: number }) {
  const reduceMotion = useReducedMotion();
  const boxRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<SVGLineElement>(null);
  const [walking, setWalking] = useState(false);
  const x = useMotionValue(0);
  const y = useMotionValue(-40);
  const rotate = useMotionValue(180);

  const drawThread = () => {
    const box = boxRef.current;
    const line = threadRef.current;
    if (!box || !line) return;
    line.setAttribute("x1", String(box.clientWidth * ANCHOR_X));
    line.setAttribute("x2", String(x.get()));
    line.setAttribute("y2", String(Math.max(0, y.get())));
  };
  useMotionValueEvent(x, "change", drawThread);
  useMotionValueEvent(y, "change", drawThread);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let alive = true;
    const W = () => box.clientWidth;
    const H = () => box.clientHeight;

    const turnTo = (tx: number, ty: number) => {
      const angle = (Math.atan2(ty - y.get(), tx - x.get()) * 180) / Math.PI + 90;
      // Take the short way round.
      const current = rotate.get();
      const delta = ((((angle - current) % 360) + 540) % 360) - 180;
      return animate(rotate, current + delta, { duration: 0.3, ease: "easeOut" });
    };

    const walkTo = async (fx: number, fy: number) => {
      const tx = fx * W();
      const ty = fy * H();
      await turnTo(tx, ty);
      const dist = Math.hypot(tx - x.get(), ty - y.get());
      setWalking(true);
      await Promise.all([
        animate(x, tx, { duration: dist / 55, ease: "linear" }),
        animate(y, ty, { duration: dist / 55, ease: "linear" }),
      ]);
      setWalking(false);
    };

    const drop = async () => {
      animate(rotate, 180, { duration: 0.4 });
      setWalking(true);
      await animate(y, REST_Y * H() + 10, { duration: 2.2, ease: [0.3, 0, 0.25, 1] });
      setWalking(false);
      await animate(y, REST_Y * H(), { duration: 0.5, ease: "easeOut" }); // the silk springs back
    };

    const run = async () => {
      x.set(ANCHOR_X * W());
      if (reduceMotion) {
        y.set(REST_Y * H());
        return;
      }
      await wait(delay * 1000);
      if (!alive) return;
      await drop();
      while (alive) {
        await wait(rand(900, 2200));
        if (!alive) return;
        if (Math.random() < 0.25) {
          // Climb back up the thread, hang there, drop again.
          await walkTo(ANCHOR_X, rand(0.08, 0.16));
          await wait(rand(1200, 2600));
          if (!alive) return;
          await drop();
          continue;
        }
        const stops = Math.round(rand(2, 4));
        for (let i = 0; i < stops && alive; i++) {
          const [fx, fy] = WEB_POINTS[Math.floor(Math.random() * WEB_POINTS.length)];
          await walkTo(fx, fy);
          await wait(rand(250, 1100));
        }
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [delay, reduceMotion, rotate, x, y]);

  return (
    <motion.div
      ref={boxRef}
      className="pointer-events-none absolute top-0 right-0 z-[15] aspect-[1096/721] w-[min(560px,62vw)]"
      initial={{ clipPath: "circle(0% at 100% 0%)", opacity: 0 }}
      animate={{ clipPath: "circle(150% at 100% 0%)", opacity: 1 }}
      transition={{ delay: delay - 1.4, duration: 2, ease: [0.4, 0, 0.2, 1] }}
      aria-hidden>
      <Image src={webImg} alt="" fill sizes="560px" unoptimized className="web-flash object-contain select-none" draggable={false} />
      <svg className="absolute inset-0 size-full overflow-visible">
        <line ref={threadRef} y1="0" stroke="rgb(225 230 245 / 0.55)" strokeWidth={0.8} />
      </svg>
      <motion.div className="absolute top-0 left-0 -mt-3 -ml-3" style={{ x, y, rotate }} data-walking={walking || undefined}>
        <SpiderShape size={26} />
      </motion.div>
    </motion.div>
  );
}

type Crawler = { x: number; y: number; angle: number; tx: number; ty: number; speed: number; pauseUntil: number; size: number };

/**
 * A few small spiders creeping over the page. They wander between random spots, stop and start, and
 * bolt away when the cursor comes near.
 */
export function Crawlers({ count = 3 }: { count?: number }) {
  const reduceMotion = useReducedMotion();
  const boxRef = useRef<HTMLDivElement>(null);
  const els = useRef<Array<HTMLDivElement | null>>([]);
  const [sizes] = useState(() => Array.from({ length: count }, () => rand(13, 20)));

  useEffect(() => {
    const box = boxRef.current;
    if (!box || reduceMotion) return;
    const pointer = { x: -9999, y: -9999 };
    const onPointer = (e: PointerEvent) => {
      const r = box.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
    };
    window.addEventListener("pointermove", onPointer, { passive: true });

    const W = () => box.clientWidth;
    const H = () => box.clientHeight;
    const pickTarget = (c: Crawler) => {
      c.tx = rand(10, W() - 10);
      c.ty = rand(10, Math.min(H() - 10, c.y + 500));
      c.speed = rand(35, 70);
    };
    const crawlers: Crawler[] = sizes.map((size) => {
      // Enter from a side edge.
      const left = Math.random() < 0.5;
      const c: Crawler = { x: left ? -20 : W() + 20, y: rand(120, Math.min(H(), 900)), angle: left ? 90 : -90, tx: 0, ty: 0, speed: 50, pauseUntil: 0, size };
      pickTarget(c);
      return c;
    });

    let last = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      crawlers.forEach((c, i) => {
        const el = els.current[i];
        if (!el) return;

        // Scatter from the cursor.
        const pd = Math.hypot(pointer.x - c.x, pointer.y - c.y);
        if (pd < 120) {
          const ax = (c.x - pointer.x) / (pd || 1);
          const ay = (c.y - pointer.y) / (pd || 1);
          c.tx = Math.max(10, Math.min(W() - 10, c.x + ax * 260));
          c.ty = Math.max(10, Math.min(H() - 10, c.y + ay * 260));
          c.speed = 240;
          c.pauseUntil = 0;
        }

        const dx = c.tx - c.x;
        const dy = c.ty - c.y;
        const dist = Math.hypot(dx, dy);
        const moving = now >= c.pauseUntil && dist > 2;
        if (moving) {
          const step = Math.min(dist, c.speed * dt);
          c.x += (dx / dist) * step;
          c.y += (dy / dist) * step;
          const target = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
          const delta = ((((target - c.angle) % 360) + 540) % 360) - 180;
          c.angle += delta * Math.min(1, dt * 10);
        } else if (dist <= 2 && now >= c.pauseUntil) {
          c.pauseUntil = now + rand(400, 3200);
          pickTarget(c);
        }
        el.style.transform = `translate(${c.x - c.size / 2}px, ${c.y - c.size / 2}px) rotate(${c.angle}deg)`;
        if (moving) el.dataset.walking = "";
        else delete el.dataset.walking;
      });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onPointer);
    };
  }, [reduceMotion, sizes]);

  if (reduceMotion) return null;
  return (
    <div ref={boxRef} className="pointer-events-none absolute inset-0 z-30 overflow-hidden" aria-hidden>
      {sizes.map((size, i) => (
        <div
          key={i}
          ref={(el) => {
            els.current[i] = el;
          }}
          className="absolute top-0 left-0 will-change-transform">
          <SpiderShape size={size} />
        </div>
      ))}
    </div>
  );
}
