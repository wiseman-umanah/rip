import Link from "next/link";
import type { ReactNode } from "react";

import { SITE } from "@/lib/site";

/** The frame for the privacy policy and the terms: the site's night sky, a mono heading, readable prose. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="min-h-dvh bg-[radial-gradient(ellipse_75%_60%_at_50%_0%,#121831_0%,#090d22_45%,#040618_80%)] px-5 py-14 sm:px-10">
      <article className="mx-auto max-w-[720px]">
        <Link href="/" className="font-mono text-xs tracking-[0.25em] text-[#8fa3e8] uppercase hover:text-ember">
          ← {SITE.name}
        </Link>
        <h1 className="mt-6 font-mono text-[28px] leading-tight font-medium text-white [-webkit-text-stroke:0.6px_currentColor] sm:text-[34px]">
          {title}
        </h1>
        <p className="mt-2 font-mono text-xs text-white/40">Last updated {SITE.legalUpdated}</p>
        <div className="legal mt-10 space-y-5 text-[15px] leading-relaxed text-white/75 [&_a]:text-ember [&_a]:underline [&_a]:underline-offset-2 [&_h2]:mt-10 [&_h2]:font-mono [&_h2]:text-lg [&_h2]:font-medium [&_h2]:text-white [&_li]:ml-5 [&_li]:list-disc [&_li]:pl-1 [&_strong]:text-white [&_ul]:space-y-2">
          {children}
        </div>
        <nav className="mt-16 flex gap-6 border-t border-white/10 pt-6 font-mono text-xs text-white/50" aria-label="Legal">
          <Link href="/privacy" className="hover:text-ember">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-ember">
            Terms
          </Link>
          <Link href="/graveyard" className="hover:text-ember">
            The graveyard
          </Link>
        </nav>
      </article>
    </main>
  );
}

/** The two legal links, small and quiet, for the landing page, the profile and the sign-in prompt. */
export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={className}>
      <Link href="/privacy" className="hover:text-ember">
        Privacy
      </Link>
      <span aria-hidden> · </span>
      <Link href="/terms" className="hover:text-ember">
        Terms
      </Link>
    </nav>
  );
}
