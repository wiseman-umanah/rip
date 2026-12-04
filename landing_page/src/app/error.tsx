"use client";

import Link from "next/link";
import { useEffect } from "react";

import { reportError } from "@/lib/report-error";

/**
 * When a scene fails to render: a themed message instead of a blank page, the error reported, and a way back.
 */
export default function SceneError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    reportError("render", error);
  }, [error]);

  return (
    <main className="grid min-h-dvh place-items-center bg-night px-6 text-center">
      <div className="max-w-md">
        <p className="font-mono text-xs tracking-[0.3em] text-[#8fa3e8] uppercase">Something stirred in the dark</p>
        <h1 className="mt-4 font-mono text-2xl font-medium text-white">The graveyard flickered out.</h1>
        <p className="mt-3 text-[15px] text-white/60">An error was caught and reported. Try lighting the candle again.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="rounded-full bg-ember px-5 py-2.5 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember">
            Try again
          </button>
          <Link href="/" className="rounded-full border border-white/30 px-5 py-2.5 text-sm text-white/80 hover:border-ember/70 hover:text-ember">
            Back to the gates
          </Link>
        </div>
      </div>
    </main>
  );
}
