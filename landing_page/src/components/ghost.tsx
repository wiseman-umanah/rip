"use client";

import { motion, useAnimate } from "motion/react";
import Image from "next/image";
import { useEffect } from "react";

import ghostImg from "@/assets/ghost.webp";
import { cn } from "@/lib/cn";
import { onHaunt } from "@/lib/haunt";
import { onStrike } from "@/lib/strike";

/**
 * The Revenant ghost: the sheet artwork with a face drawn on top in SVG, in the same 138×194 space
 * as the image. The eyes blink now and then, and flare ember-red when lightning strikes.
 */
export function Ghost({ className, blink = true }: { className?: string; blink?: boolean }) {
  const [scope, animate] = useAnimate();

  // While it moans, the ghost thins out like it's about to vanish, and its eyes sink to black.
  useEffect(() => {
    return onHaunt((haunt) => {
      if (haunt.type !== "ghost" || !scope.current) return;
      animate(scope.current, { opacity: [1, 0.45, 0.9, 0.35, 1], y: [0, -6, -2, -8, 0] }, { duration: 3.6, ease: "easeInOut" });
    });
  }, [animate, scope]);

  useEffect(() => {
    return onStrike(({ intensity }) => {
      if (!scope.current) return;
      animate(".ghost-eye", { fill: ["#2a0a0a", "#ff3d1f", "#ff3d1f", "#2a0a0a"] }, { duration: 0.9, times: [0, 0.08, 0.5, 1] });
      animate(
        scope.current,
        { x: [0, -2 * intensity, 2 * intensity, -1, 0], rotate: [0, -3 * intensity, 2 * intensity, 0] },
        { duration: 0.45 },
      );
    });
  }, [animate, scope]);

  return (
    <div ref={scope} className={cn("relative aspect-[138/194]", className)}>
      <Image src={ghostImg} alt="" fill sizes="160px" priority unoptimized className="select-none" draggable={false} />
      <svg viewBox="0 0 138 194" className="absolute inset-0 size-full overflow-visible" aria-hidden>
        <motion.g
          style={{ transformOrigin: "40px 48px", transformBox: "view-box" }}
          animate={blink ? { scaleY: [1, 1, 0.1, 1, 1, 1, 0.1, 1] } : undefined}
          transition={
            blink
              ? { duration: 5.5, times: [0, 0.6, 0.63, 0.66, 0.85, 0.88, 0.9, 0.92], repeat: Infinity, ease: "easeInOut" }
              : undefined
          }>
          <ellipse className="ghost-eye" fill="#2a0a0a" cx="27" cy="50" rx="7.5" ry="10.5" transform="rotate(-8 27 50)" />
          <ellipse className="ghost-eye" fill="#2a0a0a" cx="52" cy="47" rx="8" ry="11" transform="rotate(6 52 47)" />
        </motion.g>
        <ellipse fill="#2a0a0a" cx="36" cy="74" rx="4" ry="6.5" />
      </svg>
    </div>
  );
}
