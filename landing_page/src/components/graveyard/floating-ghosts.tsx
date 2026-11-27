"use client";

import { motion, useAnimate, useReducedMotion, useSpring } from "motion/react";
import Image, { type StaticImageData } from "next/image";
import { useEffect, useRef } from "react";

import ghost1Img from "@/assets/ghost1.webp";
import ghost2Img from "@/assets/ghost2.webp";
import { cn } from "@/lib/cn";
import { onHaunt } from "@/lib/haunt";
import { playGhostMoan, playWhoosh } from "@/lib/sound";

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const SPRING = { stiffness: 45, damping: 12, mass: 1 };

/**
 * A ghost drifting at the edge of the graveyard. It floats on its own, leans and drifts toward the
 * cursor out of curiosity, but if the cursor comes too close it shies away, fading, with a rush of
 * air. Click it and it moans, whirls and vanishes for a moment.
 */
function FloatingGhost({
  src,
  side,
  className,
  delay,
  period,
}: {
  src: StaticImageData;
  side: "left" | "right";
  className: string;
  delay: number;
  period: number;
}) {
  const reduceMotion = useReducedMotion();
  const anchorRef = useRef<HTMLDivElement>(null);
  const [scope, animate] = useAnimate();
  const ox = useSpring(0, SPRING);
  const oy = useSpring(0, SPRING);
  const tilt = useSpring(0, SPRING);
  const fade = useSpring(1, { stiffness: 70, damping: 16 });
  const busy = useRef(false);

  useEffect(() => {
    if (reduceMotion) return;
    let shy = false;
    const onMove = (e: PointerEvent) => {
      const el = anchorRef.current;
      if (!el || busy.current) return;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height * 0.35;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 170) {
        // Too close: shy away and thin out.
        ox.set((-dx / d) * 90);
        oy.set((-dy / d) * 30 + 40);
        tilt.set((-dx / d) * 14);
        fade.set(0.3);
        if (!shy) {
          shy = true;
          playWhoosh(side === "left" ? -0.8 : 0.8);
        }
      } else {
        // Curious: lean toward the cursor, a little.
        ox.set(clamp(dx * 0.05, -45, 45));
        oy.set(clamp(dy * 0.03, -30, 15));
        tilt.set(clamp(dx * 0.012, -8, 8));
        fade.set(1);
        if (d > 280) shy = false;
      }
    };
    const onLeave = () => {
      ox.set(0);
      oy.set(0);
      tilt.set(0);
      fade.set(1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [fade, ox, oy, reduceMotion, side, tilt]);

  // When a ghost moans somewhere in the dark, these two answer: they thin out and rise.
  useEffect(() => {
    return onHaunt((h) => {
      if (h.type !== "ghost" || !scope.current || busy.current) return;
      animate(scope.current, { opacity: [1, 0.35, 0.8, 0.3, 1], y: [0, -24, -10, -30, 0] }, { duration: 3.6, ease: "easeInOut" });
    });
  }, [animate, scope]);

  const onClick = async () => {
    if (busy.current || !scope.current) return;
    busy.current = true;
    playGhostMoan();
    await animate(
      scope.current,
      { rotate: [0, side === "left" ? -12 : 12, 360], scale: [1, 1.12, 0.2], opacity: [1, 1, 0] },
      { duration: 1.2, ease: "easeIn" },
    );
    await new Promise((r) => setTimeout(r, 1400));
    if (scope.current) {
      await animate(scope.current, { rotate: 0, scale: [0.6, 1], opacity: [0, 1] }, { duration: 1.2, ease: "easeOut" });
    }
    busy.current = false;
  };

  return (
    <div ref={anchorRef} className={cn("pointer-events-none fixed bottom-0 z-20", className)}>
      {/* Rises up from below the edge of the screen. */}
      <motion.div
        initial={{ y: "115%", opacity: 0 }}
        animate={{ y: "0%", opacity: 1 }}
        exit={{ y: "115%", opacity: 0, transition: { duration: 0.6, ease: "easeIn" } }}
        transition={{ delay, duration: 2.2, ease: [0.22, 1, 0.36, 1] }}>
        <motion.div style={{ x: ox, y: oy, rotate: tilt, opacity: fade }}>
          <motion.div
            animate={reduceMotion ? undefined : { y: [0, -16, 0], rotate: [0, side === "left" ? 2 : -2, 0] }}
            transition={{ duration: period, repeat: Infinity, ease: "easeInOut" }}>
            <div
              ref={scope}
              role="button"
              tabIndex={-1}
              aria-label="A wandering ghost"
              onClick={onClick}
              className="pointer-events-auto cursor-pointer">
              <Image src={src} alt="" sizes="140px" unoptimized className="ghost-glow h-auto w-full select-none" draggable={false} />
            </div>
          </motion.div>
        </motion.div>
      </motion.div>
    </div>
  );
}

/** The two ghosts from the design: one peeking up at the bottom left, the tall one at the bottom right. */
export function FloatingGhosts({ delay }: { delay: number }) {
  return (
    <>
      <FloatingGhost src={ghost1Img} side="left" className="-bottom-3 left-2 w-[clamp(78px,8.5vw,130px)]" delay={delay} period={4.6} />
      <FloatingGhost src={ghost2Img} side="right" className="-bottom-4 right-[72px] w-[clamp(64px,7vw,108px)]" delay={delay + 0.4} period={5.4} />
    </>
  );
}
