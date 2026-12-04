"use client";

import { useCallback } from "react";

import { SCENE_PATH, useScene, type SceneName } from "@/components/scene";
import { loginUrl } from "@/lib/api/auth";
import { playWhoosh } from "@/lib/sound";

/** The path the visitor should come back to: the scene, plus the open grave if there is one. */
export function scenePath(scene: SceneName, grave: string | null): string {
  return grave && scene === "graveyard" ? `${SCENE_PATH.graveyard}?grave=${encodeURIComponent(grave)}` : SCENE_PATH[scene];
}

/** A dark veil with an ember glow that closes over the page before we leave for GitHub. */
function closeVeil(): HTMLElement {
  const veil = document.createElement("div");
  veil.setAttribute("aria-hidden", "true");
  veil.style.cssText =
    "position:fixed;inset:0;z-index:9998;pointer-events:none;background:radial-gradient(ellipse at 50% 60%,rgba(255,137,4,0.18),#040618 70%)";
  document.body.appendChild(veil);
  veil.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" });
  return veil;
}

let leaving = false;

/** Starts sign-in: whoosh and veil (unless reduced motion), then hands the browser to the Worker. */
export function startSignIn(returnPath: string) {
  if (leaving) return;
  leaving = true;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const url = loginUrl(returnPath, tz);
  // Coming back with the browser's back button can restore this page from the cache: lift the veil and allow another try.
  let veil: HTMLElement | null = null;
  const onPageShow = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    window.removeEventListener("pageshow", onPageShow);
    veil?.remove();
    leaving = false;
  };
  window.addEventListener("pageshow", onPageShow);
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (reduce) {
    window.location.assign(url);
    return;
  }
  playWhoosh(0.6);
  veil = closeVeil();
  setTimeout(() => window.location.assign(url), 650);
}

/** Sign in and return to wherever the visitor is now; pass `returnPath` to override (the profile prompt does). */
export function useStartSignIn() {
  const { scene, grave } = useScene();
  return useCallback((returnPath?: string) => startSignIn(returnPath ?? scenePath(scene, grave)), [scene, grave]);
}
