"use client";

import { useState } from "react";

import { LegalLinks } from "@/components/legal-page";
import { useScene } from "@/components/scene";
import { deleteAccount } from "@/lib/api/use-soul";
import { clearProgress } from "@/lib/progress";

/**
 * The end of the profile: the legal links, and "Delete my account". Deleting takes two presses (the second
 * names exactly what goes), then the soul is signed out and returned to the gates.
 */
export function DeleteAccount({ login }: { login: string }) {
  const { go } = useScene();
  const [step, setStep] = useState<"idle" | "confirm" | "deleting" | "failed">("idle");

  const confirm = async () => {
    setStep("deleting");
    try {
      await deleteAccount();
      clearProgress();
      go("landing");
    } catch {
      setStep("failed");
    }
  };

  return (
    <section className="mt-20 border-t border-white/10 pt-8 pb-16" aria-labelledby="fine-print">
      <h2 id="fine-print" className="sr-only">
        Account
      </h2>
      <div className="flex flex-wrap items-start justify-between gap-6">
        <LegalLinks className="font-mono text-xs text-white/45" />
        <div className="max-w-[460px] text-right">
          {step === "idle" && (
            <button
              type="button"
              onClick={() => setStep("confirm")}
              className="font-mono text-xs text-white/45 underline-offset-4 hover:text-[#ff7a6b] hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#ff7a6b]">
              Delete my account
            </button>
          )}
          {step !== "idle" && (
            <div role="alertdialog" aria-labelledby="delete-title" aria-describedby="delete-body" className="rounded-2xl border border-[#ff7a6b]/40 bg-[#2a0f14]/60 p-5 text-left">
              <p id="delete-title" className="font-mono text-sm font-medium text-white">
                Lay {login} to rest for good?
              </p>
              <p id="delete-body" className="mt-2 text-[13px] leading-relaxed text-white/65">
                Your account, quests, XP, perks, streak and notifications are deleted now and can&apos;t be brought back. Your
                work on GitHub stays where it is.
              </p>
              {step === "failed" && (
                <p role="status" className="mt-3 font-mono text-xs text-[#ffb15a]">
                  The crypt didn&apos;t answer. Nothing was deleted. Try again.
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={confirm}
                  disabled={step === "deleting"}
                  className="rounded-full bg-[#e5372b] px-4 py-2 font-mono text-xs font-medium text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff7a6b]">
                  {step === "deleting" ? "Deleting…" : "Yes, delete everything"}
                </button>
                <button
                  type="button"
                  onClick={() => setStep("idle")}
                  disabled={step === "deleting"}
                  className="rounded-full border border-white/25 px-4 py-2 font-mono text-xs text-white/75 hover:border-white/50">
                  Keep my soul
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
