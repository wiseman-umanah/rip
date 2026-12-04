"use client";

import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AuthBanner } from "@/components/auth-banner";
import { Cursor } from "@/components/cursor";
import { GravePanel } from "@/components/grave-panel/grave-panel";
import { Haunting } from "@/components/haunting";
import { Hero } from "@/components/hero";
import { LaunchProvider, useLaunched } from "@/components/launch";
import { Lightning } from "@/components/lightning";
import { SCENE_PATH, SceneContext, sceneFromLocation, type SceneApi, type SceneName } from "@/components/scene";
import { SoundToggle } from "@/components/sound-toggle";
import { Underworld } from "@/components/underworld/underworld";
import { GRAVEYARD_ASSETS, LANDING_ASSETS, PROFILE_ASSETS, loadImage } from "@/lib/assets";
import { prefetchFirstPage } from "@/lib/graves-store";
import { startHymn, useSoundState } from "@/lib/sound";

/**
 * The sky that never goes away: the gradient, the storm and the bats live here, so lightning keeps
 * striking straight through every move between scenes.
 */
function Backdrop({ scene }: { scene: SceneName }) {
  const launched = useLaunched();
  return (
    <div className="pointer-events-none fixed inset-0 z-0" aria-hidden>
      <div className="absolute inset-0 bg-night" />
      <motion.div
        className="absolute inset-0 bg-[radial-gradient(ellipse_75%_60%_at_50%_0%,#121831_0%,#090d22_45%,#040618_80%)]"
        animate={{ opacity: scene === "landing" ? 1 : 0.35 }}
        transition={{ duration: 2, ease: "easeInOut" }}
      />
      <Lightning active={launched} />
      <Haunting active={launched} />
    </div>
  );
}

const ASSETS: Record<SceneName, string[]> = { landing: LANDING_ASSETS, graveyard: GRAVEYARD_ASSETS, profile: PROFILE_ASSETS };

function urlFor(scene: SceneName, grave: string | null) {
  return grave && scene === "graveyard" ? `${SCENE_PATH.graveyard}?grave=${encodeURIComponent(grave)}` : SCENE_PATH[scene];
}

function Stage({ initial }: { initial: SceneName }) {
  const launched = useLaunched();
  const sound = useSoundState();
  const [scene, setScene] = useState<SceneName>(initial);
  const [grave, setGrave] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const current = useRef({ scene, grave });
  useEffect(() => {
    current.current = { scene, grave };
  }, [scene, grave]);

  // A direct visit to /graveyard?grave=… opens that grave once the page has assembled.
  useEffect(() => {
    if (!launched) return;
    const { grave: fromUrl } = sceneFromLocation();
    if (!fromUrl) return;
    const t = setTimeout(() => {
      current.current = { scene: "graveyard", grave: fromUrl };
      setGrave(fromUrl);
    }, 2600);
    return () => clearTimeout(t);
  }, [launched]);

  const navigate = useCallback((nextScene: SceneName, nextGrave: string | null) => {
    const { scene: s, grave: g } = current.current;
    if (s === nextScene && g === nextGrave) return;
    current.current = { scene: nextScene, grave: nextGrave };
    window.history.pushState(null, "", urlFor(nextScene, nextGrave));
    if (s !== nextScene) window.scrollTo({ top: 0 });
    setScene(nextScene);
    setGrave(nextGrave);
  }, []);

  // Browser back/forward plays the same moves.
  useEffect(() => {
    const onPop = () => {
      const next = sceneFromLocation();
      current.current = next;
      setScene(next.scene);
      setGrave(next.grave);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Once the first scene is up, quietly fetch the others so no transition ever waits.
  useEffect(() => {
    if (!launched) return;
    Object.values(ASSETS)
      .flat()
      .forEach((src) => void loadImage(src));
  }, [launched]);

  // Landing visitors are probably headed for the graveyard: start fetching its first page now.
  // Nothing waits on it, so the landing animation is untouched.
  useEffect(() => {
    if (launched && initial === "landing") void prefetchFirstPage();
  }, [launched, initial]);

  // The hymn hums under the thunder for the whole visit, through every scene.
  useEffect(() => {
    if (launched && sound === "on") return startHymn();
  }, [launched, sound]);

  const api = useMemo<SceneApi>(
    () => ({
      scene,
      go: (next) => navigate(next, null),
      grave,
      openGrave: (id) => navigate("graveyard", id),
      closeGrave: () => navigate("graveyard", null),
      query,
      setQuery: (q) => {
        setQuery(q);
        // Searching from the profile takes you back to the graveyard to see the results.
        if (q && current.current.scene === "profile") navigate("graveyard", null);
      },
    }),
    [scene, grave, query, navigate],
  );

  return (
    <SceneContext value={api}>
      <Backdrop scene={scene} />
      <LayoutGroup>
        <div className="relative z-10 min-h-svh">
          <AnimatePresence>{scene === "landing" && <Hero key="landing" />}</AnimatePresence>
          <AnimatePresence>{scene !== "landing" && <Underworld key="underworld" />}</AnimatePresence>
        </div>
      </LayoutGroup>
      <GravePanel />
      <motion.div
        className="fixed right-4 bottom-4 z-50 sm:right-6 sm:bottom-6"
        initial={{ opacity: 0 }}
        animate={launched ? { opacity: 1 } : undefined}
        transition={{ delay: 2, duration: 0.8 }}>
        <SoundToggle />
      </motion.div>
      <AuthBanner />
      <Cursor />
    </SceneContext>
  );
}

/** The whole site: one continuous experience, so moving between pages is a camera move, not a load. */
export function Experience({ initial }: { initial: SceneName }) {
  return (
    <LaunchProvider assets={ASSETS[initial]} waitForGraves={initial === "graveyard"}>
      <Stage initial={initial} />
    </LaunchProvider>
  );
}
