"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

import { useLaunched } from "@/components/launch";

const MESSAGES: Record<string, string> = {
  failed: "Sign-in didn't go through. Try again.",
  denied: "Sign-in was cancelled.",
};

const SHOWN_MS = 6000;

/** Reads `?auth=…` once, drops it from the address bar (no reload, no scene change) and returns the message. */
function takeAuthResult(): string | null {
  const url = new URL(window.location.href);
  const result = url.searchParams.get("auth");
  if (result === null) return null;
  url.searchParams.delete("auth");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return MESSAGES[result] ?? null;
}

/** A short note at the top of the screen when GitHub sign-in did not complete. */
export function AuthBanner() {
  const launched = useLaunched();
  const reduceMotion = useReducedMotion();
  const [result, setResult] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // Shown only once the curtain has lifted, so the launch animation still plays first.
  const message = launched && !dismissed ? result : null;

  // Read it straight away so the address bar is clean even while the loader is still up.
  useEffect(() => {
    const t = setTimeout(() => {
      const found = takeAuthResult();
      if (found) setResult(found);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setDismissed(true), SHOWN_MS);
    return () => clearTimeout(t);
  }, [message]);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[60] flex justify-center px-4">
      <AnimatePresence>
        {message && (
          <motion.p
            key={message}
            role="status"
            className="rounded-full border border-ember/60 bg-[#0d1230]/95 px-5 py-2.5 font-mono text-[13px] text-white shadow-[0_12px_40px_-10px_rgba(0,0,0,0.9),0_0_30px_-8px_rgba(255,137,4,0.35)] backdrop-blur-xl"
            initial={reduceMotion ? false : { opacity: 0, y: -16, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={reduceMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -10, transition: { duration: 0.4 } }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}>
            {message}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
