"use client";

import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";

import { onStrike } from "@/lib/strike";

const INTERACTIVE = 'a, button:not(:disabled), [role="button"], [role="checkbox"], label, input';

/** A burst of ghost-light sparks: clicks with a mouse, every tap on a touch screen. */
function burst(layer: HTMLElement, x: number, y: number, big: boolean) {
  const ring = document.createElement("span");
  ring.className = "pointer-events-none absolute rounded-full border border-[#bfeaff]/70";
  const size = big ? 56 : 34;
  Object.assign(ring.style, { left: `${x - size / 2}px`, top: `${y - size / 2}px`, width: `${size}px`, height: `${size}px` });
  layer.appendChild(ring);
  ring
    .animate([{ transform: "scale(0.2)", opacity: 0.9 }, { transform: "scale(1.4)", opacity: 0 }], { duration: 650, easing: "cubic-bezier(.2,.7,.3,1)" })
    .finished.then(() => ring.remove(), () => ring.remove());

  const n = big ? 10 : 7;
  for (let i = 0; i < n; i++) {
    const p = document.createElement("span");
    p.className = "pointer-events-none absolute size-1 rounded-full bg-[#d9f6ff] shadow-[0_0_6px_2px_rgba(140,220,255,0.8)]";
    Object.assign(p.style, { left: `${x - 2}px`, top: `${y - 2}px` });
    layer.appendChild(p);
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.6;
    const d = (big ? 46 : 30) + Math.random() * 24;
    p.animate(
      [
        { transform: "translate(0,0) scale(1)", opacity: 1 },
        { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d + 14}px) scale(0.2)`, opacity: 0 },
      ],
      { duration: 700 + Math.random() * 300, easing: "cubic-bezier(.15,.7,.3,1)" },
    ).finished.then(() => p.remove(), () => p.remove());
  }
}

/**
 * The cursor's companion: a will-o'-wisp. The arrow itself is a CSS cursor (bone-white, a skeletal
 * finger over anything clickable; see globals.css), so pointing is always instant and precise. The
 * wisp trails behind it on a lag, as if something were following you: it stretches when you move
 * fast, circles when you stop, swells over things you can press, sparks when you click and blazes
 * when lightning strikes. Its faint halo lights the page around it.
 *
 * Touch screens have no cursor, so there every tap leaves a burst of ghost-light instead. With
 * reduced motion, there's no wisp and no bursts.
 */
export function Cursor() {
  const reduceMotion = useReducedMotion();
  const layerRef = useRef<HTMLDivElement>(null);
  const wispRef = useRef<HTMLDivElement>(null);
  const haloRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = layerRef.current;
    const wisp = wispRef.current;
    const halo = haloRef.current;
    if (!layer || !wisp || !halo || reduceMotion) return;
    const fine = window.matchMedia("(pointer: fine)").matches;

    if (!fine) {
      const onTap = (e: PointerEvent) => burst(layer, e.clientX, e.clientY, false);
      window.addEventListener("pointerdown", onTap, { passive: true });
      return () => window.removeEventListener("pointerdown", onTap);
    }

    const pointer = { x: -100, y: -100 };
    const pos = { x: -100, y: -100 };
    let lastMove = 0;
    let hovering = false;
    let visible = false;
    let flareUntil = 0;
    let raf = 0;

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (!visible) {
        visible = true;
        pos.x = pointer.x;
        pos.y = pointer.y;
        wisp.style.opacity = "1";
        halo.style.opacity = "1";
      }
      lastMove = performance.now();
      hovering = !!(e.target as Element | null)?.closest?.(INTERACTIVE);
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || e.pointerType === "pen") burst(layer, e.clientX, e.clientY, hovering);
      else burst(layer, e.clientX, e.clientY, false);
    };
    const onLeave = () => {
      visible = false;
      wisp.style.opacity = "0";
      halo.style.opacity = "0";
    };
    const offStrike = onStrike(({ intensity }) => {
      flareUntil = performance.now() + 500 + intensity * 400;
    });

    const frame = (now: number) => {
      const idle = now - lastMove > 2200;
      // Trails just behind and below the arrow; when you stop, it starts to circle you.
      const t = now / 1000;
      const tx = idle ? pointer.x + Math.cos(t * 1.4) * 30 : pointer.x + 16;
      const ty = idle ? pointer.y + Math.sin(t * 1.9) * 20 + 6 : pointer.y + 20;
      const k = idle ? 0.04 : 0.14;
      const vx = (tx - pos.x) * k;
      const vy = (ty - pos.y) * k;
      pos.x += vx;
      pos.y += vy;

      const speed = Math.min(30, Math.hypot(vx, vy));
      const angle = (Math.atan2(vy, vx) * 180) / Math.PI;
      const flare = now < flareUntil ? 1.8 : 1;
      const grow = (hovering ? 1.45 : 1) * flare;
      // Flickers like a flame.
      const flicker = 0.85 + Math.sin(t * 13) * 0.05 + Math.sin(t * 7.3) * 0.05;
      wisp.style.transform = `translate(${pos.x}px, ${pos.y}px) rotate(${angle}deg) scale(${(1 + speed / 35) * grow}, ${(1 - speed / 110) * grow})`;
      wisp.style.filter = `brightness(${flicker * (hovering ? 1.25 : 1) * (flare > 1 ? 1.5 : 1)})`;
      halo.style.transform = `translate(${pos.x}px, ${pos.y}px) scale(${grow})`;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(raf);
      offStrike();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [reduceMotion]);

  if (reduceMotion) return null;
  return (
    <div ref={layerRef} className="pointer-events-none fixed inset-0 z-[80] overflow-hidden" aria-hidden>
      {/* The faint light it casts on the page. */}
      <div ref={haloRef} className="absolute top-0 left-0 opacity-0 transition-opacity duration-500">
        <div className="size-[260px] -translate-1/2 rounded-full bg-[radial-gradient(circle,rgba(150,215,255,0.09),transparent_65%)] mix-blend-screen" />
      </div>
      {/* The wisp: a cold flame with a bright heart. */}
      <div ref={wispRef} className="absolute top-0 left-0 opacity-0 transition-opacity duration-500">
        <div className="relative -translate-1/2">
          <span className="absolute top-1/2 left-1/2 size-9 -translate-1/2 rounded-full bg-[radial-gradient(circle,rgba(120,210,255,0.45),transparent_70%)] blur-[2px]" />
          <span className="block size-2.5 rounded-full bg-[radial-gradient(circle,#ffffff,#bfeaff_45%,#6cc8ff)] shadow-[0_0_10px_3px_rgba(140,220,255,0.75)]" />
        </div>
      </div>
    </div>
  );
}
