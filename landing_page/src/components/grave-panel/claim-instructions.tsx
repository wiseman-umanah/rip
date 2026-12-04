"use client";

import { useEffect, useState } from "react";

import type { Quest } from "../../../shared/quests";
import type { QuestsView } from "@/lib/api/quests";
import type { QuestProblem } from "@/lib/use-quests";

/** One shell command, shown as plain text (never HTML), with a copy button. */
function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="group flex items-center gap-3 rounded-lg bg-black/60 px-4 py-2.5 font-mono text-[12.5px] text-[#22b34c]">
      <span className="text-[#5b67a8] select-none">$</span>
      <span className="min-w-0 flex-1 break-all">{text}</span>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
        className="shrink-0 text-[11px] text-white/30 transition-colors hover:text-white/70"
        aria-label={`Copy: ${text}`}>
        {copied ? "copied" : "copy"}
      </button>
    </div>
  );
}

function Countdown({ seconds }: { seconds: number }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return <>{left > 0 ? `in ${left}s` : "now"}</>;
}

const PROBLEM_TEXT: Record<Exclude<QuestProblem["kind"], "claim" | "throttled">, string> = {
  unavailable: "GitHub didn't answer the summons. Your claims are safe; try again in a moment.",
  incomplete: "Not every quest got a verdict this time. The rest will be checked on the next pass.",
};

/**
 * How to do the work: fork, branch, push, then "Check my work". Every address and command is built
 * from validated response fields and rendered as text or an href, never as HTML.
 */
export function ClaimInstructions({
  view,
  claimed,
  checking,
  problem,
  onCheck,
}: {
  view: QuestsView;
  claimed: Quest[];
  checking: boolean;
  problem: QuestProblem | null;
  onCheck: () => void;
}) {
  const [owner, name] = view.upstream.split("/") as [string, string];
  const inProgress = (view.claims ?? []).some((c) => c.status === "in_progress");
  const forkUrl = `https://github.com/${owner}/${name}/fork`;
  const cloneOwner = view.fork?.owner ?? "<your-login>";
  const cloneName = view.fork?.name ?? name;

  return (
    <div className="mt-6 rounded-2xl border border-[#2b3670] bg-[#11183d]/80 px-5 py-6 sm:px-8">
      <p className="font-mono text-xs tracking-wider text-[#8fa3e8] uppercase">How to raise it</p>
      <ol className="mt-4 space-y-4 text-[14px] text-white/80">
        <li>
          <span className="font-mono text-ember">1.</span>{" "}
          {view.fork ? (
            <>
              Your fork: <span className="font-mono text-white">{view.fork.owner}/{view.fork.name}</span>
            </>
          ) : (
            <>
              <a
                href={forkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-ember underline underline-offset-4 hover:text-[#ffb15a]">
                Fork on GitHub
              </a>{" "}
              <span className="text-white/50">(keep the same name, so we can find it)</span>
            </>
          )}
        </li>
        <li className="space-y-2">
          <p>
            <span className="font-mono text-ember">2.</span> Clone it and dig on the resurrection branch:
          </p>
          <Command text={`git clone https://github.com/${cloneOwner}/${cloneName}.git`} />
          <Command text={`git switch -c ${view.branch}`} />
        </li>
        <li>
          <span className="font-mono text-ember">3.</span> Fix what your quests ask, then push:
          <ul className="mt-2 space-y-1 pl-5">
            {claimed.map((q) => (
              <li key={q.id} className="list-disc font-mono text-[12.5px] text-white/70 marker:text-ember">
                {q.title}
              </li>
            ))}
          </ul>
          <div className="mt-2">
            <Command text={`git push -u origin ${view.branch}`} />
          </div>
        </li>
      </ol>

      {view.installUrl && (
        <p className="mt-5 text-[13px] text-white/50">
          Want verdicts the moment you push?{" "}
          <a href={view.installUrl} target="_blank" rel="noopener noreferrer" className="text-[#8fa3e8] underline underline-offset-4 hover:text-white">
            Install Revenant on your fork
          </a>
          . Without it, the graveyard still checks every few minutes.
        </p>
      )}

      {inProgress && (
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={onCheck}
            disabled={checking || problem?.kind === "throttled"}
            className="cta-glow rounded-full bg-ember px-6 py-2.5 font-mono text-sm font-medium text-white outline-offset-2 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-60">
            {checking ? "Listening at the grave…" : "Check my work"}
          </button>
          {problem?.kind === "throttled" && (
            <span role="status" className="font-mono text-xs text-white/60">
              The dead need a moment. Ask again <Countdown seconds={problem.seconds} />.
            </span>
          )}
          {(problem?.kind === "unavailable" || problem?.kind === "incomplete") && (
            <span role="status" className="font-mono text-xs text-white/60">
              {PROBLEM_TEXT[problem.kind]}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
