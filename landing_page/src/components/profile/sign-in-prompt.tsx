"use client";

import { motion } from "motion/react";
import Link from "next/link";

import { GithubMark } from "@/components/github-mark";
import { useStartSignIn } from "@/lib/start-sign-in";

const EASE = [0.22, 1, 0.36, 1] as const;

/** Shown in place of the stats, perks, shifts and tended graves when nobody is signed in. */
export function SignInPrompt({ delay, error }: { delay: number; error: boolean }) {
  const startSignIn = useStartSignIn();

  return (
    <motion.section
      className="mt-12 flex flex-col items-center gap-5 rounded-[20px] border border-dashed border-white/15 bg-[#19214f]/60 px-6 py-12 text-center"
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, duration: 0.7, ease: EASE }}
      aria-labelledby="signin-title">
      <h2 id="signin-title" className="font-mono text-lg font-medium text-white [-webkit-text-stroke:0.4px_currentColor]">
        The crypt doesn&apos;t know your name yet
      </h2>
      <p className="max-w-[460px] text-[15px] leading-relaxed text-white/60">
        Sign in with GitHub to keep your graveyard shifts, earn perks and tend the graves you raise.
      </p>
      {error && (
        <p role="status" className="font-mono text-xs text-[#ffb15a]">
          The crypt didn&apos;t answer just now. Signing in may still work.
        </p>
      )}
      <button
        type="button"
        onClick={() => startSignIn("/profile")}
        className="inline-flex items-center gap-2.5 rounded-full bg-ember px-5 py-2.5 font-mono text-sm font-medium text-white shadow-[0_8px_24px_-10px_rgba(255,137,4,0.9)] transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ember">
        <GithubMark className="size-4" />
        Sign in with GitHub
      </button>
      <p className="font-mono text-[11px] text-white/40">
        By signing in you accept the{" "}
        <Link href="/terms" className="underline underline-offset-2 hover:text-ember">
          terms
        </Link>{" "}
        and the{" "}
        <Link href="/privacy" className="underline underline-offset-2 hover:text-ember">
          privacy policy
        </Link>
        .
      </p>
    </motion.section>
  );
}
