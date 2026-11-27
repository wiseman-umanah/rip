"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";

import { FloatingGhosts } from "@/components/graveyard/floating-ghosts";
import { Graveyard } from "@/components/graveyard/graveyard";
import { Crawlers, Web } from "@/components/graveyard/spiders";
import { useLaunched } from "@/components/launch";
import { Profile } from "@/components/profile/profile";
import { useScene } from "@/components/scene";
import { TopBar } from "@/components/underworld/topbar";

/**
 * Everything past the gates. The top bar, the web and its spider, the crawlers and the ghosts stay
 * put; only the page beneath them changes (graveyard ⇄ profile), so moving between them feels like
 * the camera turning, not a new page loading.
 */
export function Underworld() {
  const launched = useLaunched();
  const { scene } = useScene();
  // The first page plays the full entrance (it arrives with the top bar). Later switches are quicker.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), 3200);
    return () => clearTimeout(t);
  }, []);

  if (!launched) return null;

  return (
    <motion.div id="underworld" className="relative min-h-svh overflow-x-clip pb-48" exit={{ opacity: 0, transition: { duration: 0.6 } }}>
      <Web delay={2.8} />
      <TopBar intro />
      <AnimatePresence mode="wait">
        {scene === "profile" ? <Profile key="profile" quick={settled} /> : <Graveyard key="graveyard" quick={settled} />}
      </AnimatePresence>
      <Crawlers count={3} />
      <FloatingGhosts delay={2.4} />
    </motion.div>
  );
}
