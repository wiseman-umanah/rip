"use client";

import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "motion/react";
import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";

import graveCoverImg from "@/assets/grave-cover.webp";
import { BREACH_AT, BREACH_DURATION, WallBreach, breachClip, makeBreach } from "@/components/grave-panel/wall-breach";
import { useScene } from "@/components/scene";
import type { GraveDetails } from "../../../shared/grave";
import { cn } from "@/lib/cn";
import { perkById } from "@/lib/perks";
import { ClaimInstructions } from "@/components/grave-panel/claim-instructions";
import { GhostTerminal } from "@/components/grave-panel/ghost-terminal";
import { QuestRow } from "@/components/grave-panel/quest-row";
import { ShipCard } from "@/components/grave-panel/ship-card";
import { useSoul } from "@/lib/api/use-soul";
import { earnedPerks, useProgress, type PerkId } from "@/lib/progress";
import { startSignIn } from "@/lib/start-sign-in";
import { useQuests } from "@/lib/use-quests";
import { deriveGrave } from "@/lib/quest-derive";
import { SPIRIT_STYLE, TIERS, languageStyle, spiritFor, tierFor, toGrave } from "@/lib/repos";
import { useGraveDetails } from "@/lib/use-grave-details";
import { playLaugh, playQuestChime, playResurrection, playStoneCrack, playWhoosh } from "@/lib/sound";
import { requestStrike } from "@/lib/strike";

const EASE = [0.22, 1, 0.36, 1] as const;
/** Contents start arriving once the wall is open. */
const C = BREACH_AT + BREACH_DURATION * 0.6;

function Reveal({ at, children, className }: { at: number; children: React.ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: C + at, duration: 0.7, ease: EASE }}>
      {children}
    </motion.div>
  );
}

/** The grave's cover art: drifts with the cursor, and its candle flares when a quest is fixed. */
function Cover({ flare, risen }: { flare: number; risen: boolean }) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const x = useSpring(useTransform(mx, [-1, 1], [-10, 10]), { stiffness: 80, damping: 18 });
  const y = useSpring(useTransform(my, [-1, 1], [-6, 6]), { stiffness: 80, damping: 18 });

  return (
    <motion.div
      ref={ref}
      onPointerMove={(e) => {
        if (reduceMotion || !ref.current) return;
        const r = ref.current.getBoundingClientRect();
        mx.set(((e.clientX - r.left) / r.width) * 2 - 1);
        my.set(((e.clientY - r.top) / r.height) * 2 - 1);
      }}
      onPointerLeave={() => {
        mx.set(0);
        my.set(0);
      }}
      className={cn(
        "relative aspect-[662/250] overflow-hidden rounded-[18px] transition-shadow duration-700",
        risen && "shadow-[0_0_60px_-10px_rgba(52,199,104,0.6)]",
      )}
      initial={{ clipPath: "inset(100% 0 0 0 round 18px)" }}
      animate={{ clipPath: "inset(0% 0 0 0 round 18px)" }}
      transition={{ delay: C + 0.25, duration: 1, ease: EASE }}>
      <motion.div className="absolute -inset-3" style={{ x, y }}>
        <Image src={graveCoverImg} alt="" fill sizes="(min-width: 768px) 700px, 100vw" unoptimized className="object-cover" />
        {/* The candle on the headstone. */}
        <motion.span
          key={flare}
          className="absolute top-[26.5%] left-[43.6%] size-16 -translate-1/2 rounded-full"
          initial={{ scale: flare ? 3 : 1 }}
          animate={{ scale: 1 }}
          transition={{ duration: 1.2, ease: "easeOut" }}
          aria-hidden>
          <span className="candle-flicker block size-full rounded-full bg-[radial-gradient(circle,rgba(255,220,140,0.9),rgba(255,140,30,0.35)_35%,transparent_70%)]" />
        </motion.span>
      </motion.div>
      {risen && (
        <motion.div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_60%,rgba(80,240,140,0.35),transparent_65%)]"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 1, 0.55] }}
          transition={{ duration: 2 }}
          aria-hidden
        />
      )}
    </motion.div>
  );
}

function HauntMeter({ score, risen }: { score: number; risen: boolean }) {
  const value = risen ? 0 : score;
  const tier = tierFor(score);
  const shown = useMotionValue(0);
  const text = useTransform(shown, (v) => `${Math.round(v)}/100`);
  useEffect(() => {
    const c = animate(shown, value, { delay: C + 0.9, duration: 1.4, ease: EASE });
    return () => c.stop();
  }, [value, shown]);

  return (
    <div>
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs tracking-wider text-[#8fa3e8] uppercase">Haunt meter</p>
          <p className="mt-1 text-[13px] text-white">{risen ? "At peace. The grave is quiet." : tier.omen}</p>
        </div>
        <motion.p className="font-mono text-[32px] leading-none font-medium text-white [-webkit-text-stroke:0.8px_currentColor]">{text}</motion.p>
      </div>
      <div className="relative mt-4 h-2.5 overflow-hidden rounded-full bg-[#1a2148]">
        <motion.div
          className={cn("h-full rounded-full", risen ? "bg-[#34c768]" : "bg-ember shadow-[0_0_12px_rgba(255,137,4,0.7)]")}
          initial={{ width: 0 }}
          animate={{ width: `${value}%` }}
          transition={{ delay: C + 0.9, duration: 1.4, ease: EASE }}
        />
        {[25, 50, 75].map((p) => (
          <span key={p} className="absolute inset-y-0 w-px bg-white/80" style={{ left: `${p}%` }} aria-hidden />
        ))}
      </div>
      <div className="mt-2 grid grid-cols-4 text-[13px] text-white/35">
        {TIERS.map((t, i) => (
          <span key={t.spirit} className={cn(i === 0 ? "text-left" : i === 3 ? "text-right" : "text-center", !risen && t === tier && "text-ember")}>
            {t.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function FolderIcon() {
  return (
    <svg viewBox="0 0 20 20" className="size-4 shrink-0 text-ember" fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden>
      <path d="M2.5 5.5a1 1 0 0 1 1-1h4l1.5 1.8h7.5a1 1 0 0 1 1 1v7.2a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1Z" />
      <path d="M2.5 8.5h15" />
    </svg>
  );
}

function FileIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={cn("size-4 shrink-0", className)} fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden>
      <path d="M5 2.5h6.5L15 6v11.5H5Z" />
      <path d="M11.5 2.5V6H15" />
    </svg>
  );
}

function PerkToast({ perk, onDone }: { perk: PerkId; onDone: () => void }) {
  const p = perkById(perk);
  useEffect(() => {
    const t = setTimeout(onDone, 3600);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <motion.div
      role="status"
      className="pointer-events-none fixed right-6 bottom-24 z-[60] flex items-center gap-3 rounded-2xl border border-white/10 bg-[#121a45]/95 py-3 pr-5 pl-3 shadow-[0_20px_60px_-10px_rgba(0,0,0,0.8)] backdrop-blur"
      style={{ boxShadow: `0 0 40px -6px ${p.glow}` }}
      initial={{ opacity: 0, y: 40, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 20, transition: { duration: 0.3 } }}
      transition={{ type: "spring", stiffness: 260, damping: 20 }}>
      <motion.span initial={{ rotate: -30, scale: 0 }} animate={{ rotate: 0, scale: 1 }} transition={{ delay: 0.15, type: "spring" }}>
        <Image src={p.image} alt="" sizes="44px" unoptimized className="h-11 w-auto" />
      </motion.span>
      <span>
        <span className="block font-mono text-[11px] tracking-widest text-ember uppercase">Perk unlocked</span>
        <span className="block font-mono text-sm font-medium text-white">{p.name}</span>
      </span>
    </motion.div>
  );
}

const INSTALL_NOTES: Record<string, string> = {
  linked: "Revenant now listens to your fork. Verdicts arrive as soon as you push.",
  denied: "That installation belongs to another account, so it wasn't linked.",
  unavailable: "The installation couldn't be confirmed right now. The graveyard will still check your work.",
};

/** The contents of one grave: everything in side.png, and the quests that bring it back. */
function GraveBody({ data }: { data: GraveDetails }) {
  const soul = useSoul();
  const progress = useProgress();
  const grave = useMemo(() => toGrave(data), [data]);
  const details = useMemo(() => deriveGrave(data), [data]);
  const q = useQuests(grave.id, soul.status);
  const view = q.load.status === "loaded" ? q.load.view : null;
  const signedIn = soul.status === "signed-in";
  // Risen by anyone: the grave itself rests. The visitor's own rising shows on their ship card.
  const risen = grave.risen || view?.risen === true;
  const spirit = SPIRIT_STYLE[spiritFor(grave, risen)];
  // The candle on the headstone flares each time a quest is verified while you watch.
  const flare = q.justVerified?.at ?? 0;
  const [toasts, setToasts] = useState<PerkId[]>([]);
  // Coming back from installing the app on a fork: read once; the effect below cleans the address.
  const [installNote] = useState<string | null>(() =>
    typeof window === "undefined" ? null : (INSTALL_NOTES[new URL(window.location.href).searchParams.get("install") ?? ""] ?? null),
  );

  // A quest verified while you watch: the chime.
  useEffect(() => {
    if (q.justVerified) playQuestChime();
  }, [q.justVerified]);

  // The grave rises while you watch: lightning overhead and the choir. Never on first load.
  useEffect(() => {
    if (!q.justRose) return;
    requestStrike(1);
    playResurrection();
  }, [q.justRose]);

  // A perk earned by a live verification or rising: one toast each. Perks already held on arrival stay quiet.
  const perksSeen = useRef<PerkId[] | null>(null);
  useEffect(() => {
    if (progress.status !== "loaded") return;
    const now = earnedPerks(progress);
    if (perksSeen.current === null) {
      perksSeen.current = now;
      return;
    }
    const fresh = now.filter((p) => !perksSeen.current!.includes(p));
    perksSeen.current = now;
    if (fresh.length > 0) setToasts((t) => [...t, ...fresh]);
  }, [progress]);

  // Remove `install=` from the address without a reload, so the message doesn't come back on refresh.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("install")) return;
    url.searchParams.delete("install");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const claimOf = (questId: number) => view?.claims?.find((c) => c.questId === questId) ?? null;
  const claimed = (view?.quests ?? []).filter((quest) => {
    const c = claimOf(quest.id);
    return c !== null && c.status !== "abandoned";
  });
  const returnPath = `/graveyard?grave=${grave.id}`;
  const onClaim = (questId: number) => (signedIn ? void q.claim(questId) : startSignIn(returnPath));

  return (
    <div className="relative">
      <Reveal at={0} className="flex flex-wrap items-center gap-2">
        <motion.span layout className={cn("rounded-full px-3.5 py-1 font-mono text-xs", spirit.className)}>
          {spirit.label}
        </motion.span>
        <span className={cn("rounded-full border px-3 py-0.5 font-mono text-xs", languageStyle(grave.language))}>{grave.language}</span>
      </Reveal>

      <h2 id="grave-title" className="mt-4 font-mono text-[34px] leading-none font-medium tracking-tight break-all text-white [-webkit-text-stroke:1.2px_currentColor] sm:text-[44px]">
        {grave.name.split("").map((ch, i) => (
          <motion.span
            key={i}
            className="inline-block"
            initial={{ opacity: 0, y: 22, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ delay: C + 0.05 + i * 0.03, duration: 0.5, ease: EASE }}>
            {ch}
          </motion.span>
        ))}
      </h2>
      <Reveal at={0.2}>
        <p className="mt-3 font-mono text-lg text-[#9aa3b8]">
          Born {grave.born} · † {grave.died} · ★ {grave.stars}
        </p>
        {data.description && <p className="mt-3 text-[15px] leading-snug break-words text-[#a3a8b8]">{data.description}</p>}
      </Reveal>

      {installNote && (
        <p role="status" className="mt-5 rounded-xl border border-[#2b3670] bg-[#11183d] px-5 py-3 font-mono text-xs text-[#8fa3e8]">
          {installNote}
        </p>
      )}

      <div className="mt-8">
        <Cover flare={flare} risen={risen} />
      </div>

      <Reveal at={0.55} className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {[
          ["Cause of death", grave.causeOfDeath],
          ["Silent for", `${data.silentDays.toLocaleString()} days`],
          ["License", data.license ?? "None declared"],
          ["Default branch", data.defaultBranch],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-[#2a3566] bg-[#151d45]/60 px-5 py-4">
            <p className="font-mono text-xs tracking-wider text-[#8fa3e8] uppercase">{label}</p>
            <p className="mt-1.5 text-base text-white">{value}</p>
          </div>
        ))}
      </Reveal>

      <Reveal at={0.75} className="mt-10">
        <HauntMeter score={grave.score} risen={risen} />
      </Reveal>

      <Reveal at={0.95} className="mt-12">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="text-lg font-semibold text-white">Repository</h3>
          <a href={`https://github.com/${details.repo}`} target="_blank" rel="noopener noreferrer" className="truncate text-[13px] text-white/40 hover:text-white/70">
            {details.repo}
          </a>
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-4 text-[13px] text-white/40">
          <span className="truncate">{details.branch}</span>
          <span className="shrink-0">
            {details.files} files · {risen ? 0 : details.needFixing} need fixing
          </span>
        </div>
        <div className="mt-5 rounded-2xl border border-[#1d2240] bg-black px-6 py-6 sm:px-10">
          {!data.treeAvailable && (
            <p className="py-1.5 font-mono text-sm text-white/50">The files could not be read from the grave. The quests below still stand.</p>
          )}
          {details.tree.map((node, i) => {
            const needsFix = node.needsFix === true && !risen;
            return (
              <motion.div
                key={`${node.path}-${i}`}
                className={cn("flex items-center gap-2 py-1.5 text-[15px]", node.depth ? "pl-7" : "")}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: C + 1.1 + i * 0.05, duration: 0.4 }}>
                {node.kind === "dir" ? <FolderIcon /> : <FileIcon className={needsFix ? "text-[#f5d020]" : "text-white/70"} />}
                <span className={needsFix ? "text-[#f5d020]" : "text-white/90"}>{node.path}</span>
                {needsFix && <span className="ml-auto rounded-full border border-[#f5d020] px-2.5 py-0.5 text-xs text-[#f5d020]">Needs Fix</span>}
              </motion.div>
            );
          })}
          {data.treeTruncated && <p className="pt-2 font-mono text-xs text-white/40">…and more files than the crypt can show.</p>}
        </div>
      </Reveal>

      <Reveal at={1.25} className="mt-12">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="text-lg font-semibold text-white">Quests</h3>
          {soul.status === "signed-out" && view && view.quests.length > 0 && (
            <button type="button" onClick={() => startSignIn(returnPath)} className="font-mono text-xs text-ember underline-offset-4 hover:underline">
              Sign in with GitHub to take one
            </button>
          )}
        </div>
        {q.load.status === "loading" && (
          <p role="status" className="mt-4 font-mono text-sm text-white/50">
            Reading the grave&apos;s unfinished business…
          </p>
        )}
        {q.load.status === "failed" && (
          <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-[#2b3670] bg-[#1a2350] px-6 py-5">
            <span className="flex-1 font-mono text-sm text-white/60">The quests couldn&apos;t be read from the grave just now.</span>
            <button type="button" onClick={q.retry} className="rounded-full border border-ember px-4 py-1.5 font-mono text-xs text-ember hover:bg-ember/10">
              Try again
            </button>
          </div>
        )}
        {view && view.quests.length === 0 && (
          <p className="mt-4 font-mono text-sm text-white/50">This grave asks nothing of you. Its signals show no fix we can check yet.</p>
        )}
        {view && view.quests.length > 0 && (
          <div className="mt-4 space-y-4">
            {view.quests.map((quest, i) => (
              <QuestRow
                key={quest.id}
                quest={quest}
                claim={claimOf(quest.id)}
                signedIn={signedIn}
                busy={q.claiming === quest.id}
                error={q.problem?.kind === "claim" && q.problem.questId === quest.id ? q.problem.message : null}
                celebrate={q.justVerified?.ids.includes(quest.id) === true}
                delay={0.05 + i * 0.08}
                onClaim={() => onClaim(quest.id)}
                onRest={() => void q.rest(quest.id)}
              />
            ))}
          </div>
        )}
        {view && signedIn && claimed.length > 0 && !risen && (
          <ClaimInstructions view={view} claimed={claimed} checking={q.checking} problem={q.problem} onCheck={() => void q.check()} />
        )}
      </Reveal>

      <Reveal at={1.7} className="mt-10">
        <h3 className="text-lg font-semibold text-white">Ship it</h3>
        {view ? (
          <ShipCard view={view} graveName={grave.name} signedIn={signedIn} />
        ) : (
          <div className="mt-4 h-[66px] rounded-xl border border-[#2b3670] bg-[#1a2350]/50" aria-hidden />
        )}
      </Reveal>

      <Reveal at={1.9} className="mt-10">
        <p className="mb-3 font-mono text-[13px] text-[#8fa3e8]">Terminal</p>
        <GhostTerminal graveName={grave.name} view={view} signedIn={signedIn} />
      </Reveal>

      <AnimatePresence>
        {toasts.slice(0, 1).map((perk) => (
          <PerkToast key={perk} perk={perk} onDone={() => setToasts((t) => t.slice(1))} />
        ))}
      </AnimatePresence>
    </div>
  );
}

/** What the panel shows while the details are on their way, or when there are none to show. */
function GraveNotice({ id, state, onClose }: { id: string; state: "loading" | "empty" | "error"; onClose: () => void }) {
  const text =
    state === "loading"
      ? ["Unearthing the grave…", "The candle flickers while the dead are counted."]
      : state === "empty"
        ? ["This grave is empty", "No spirit rests under that name."]
        : ["The grave would not open", "The gravedigger could not reach it. Try again in a moment."];
  return (
    <Reveal at={0} className="pt-6">
      <h2 id="grave-title" className="font-mono text-[28px] leading-tight font-medium break-all text-white sm:text-[36px]">
        {text[0]}
      </h2>
      <p role={state === "loading" ? "status" : undefined} className="mt-3 font-mono text-sm text-[#9aa3b8]">
        {text[1]} <span className="text-white/30">{id}</span>
      </p>
      {state !== "loading" && (
        <button
          type="button"
          onClick={onClose}
          className="mt-8 rounded-full border border-ember px-6 py-2.5 font-mono text-sm text-ember outline-offset-2 hover:bg-ember/10 focus-visible:outline-2 focus-visible:outline-ember">
          Back to the graveyard
        </button>
      )}
    </Reveal>
  );
}

/** One opened grave: the backdrop, the breach and the panel. */
function Panel({ id, onClose }: { id: string; onClose: () => void }) {
  const loaded = useGraveDetails(id);
  const reduceMotion = useReducedMotion();
  const [breach] = useState(makeBreach);
  const [clip] = useState(() => breachClip(breach));
  const closeRef = useRef<HTMLButtonElement>(null);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // The wall cracks, gives way, and something laughs. (Runs once per opening.)
  useEffect(() => {
    playStoneCrack();
    const laugh = setTimeout(playLaugh, (BREACH_AT + 0.15) * 1000);
    const focus = setTimeout(() => closeRef.current?.focus({ preventScroll: true }), (BREACH_AT + BREACH_DURATION) * 1000);
    let shake: ReturnType<typeof animate> | undefined;
    const shakeT = setTimeout(() => {
      const el = document.getElementById("underworld");
      if (el && !reduceMotion) shake = animate(el, { x: [0, -9, 8, -6, 5, -2, 0] }, { duration: 0.5 });
    }, BREACH_AT * 1000);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCloseRef.current();
    window.addEventListener("keydown", onKey);
    document.documentElement.style.overflow = "hidden";
    return () => {
      clearTimeout(laugh);
      clearTimeout(focus);
      clearTimeout(shakeT);
      shake?.stop();
      window.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = "";
    };
  }, [reduceMotion]);

  return (
    <>
      {/* The graveyard dims and blurs behind the open grave. */}
      <motion.div
        className="fixed inset-0 z-[45] bg-[#02030c]/55 backdrop-blur-[10px]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { delay: 0.25, duration: 0.5 } }}
        transition={{ delay: 0.1, duration: 0.6 }}
        onClick={onClose}
        aria-hidden
      />
      {/* Blood-red at the edges as the wall breaks. */}
      <motion.div
        className="pointer-events-none fixed inset-0 z-[47] bg-[radial-gradient(ellipse_at_center,transparent_45%,rgba(110,0,0,0.55))]"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1, 0] }}
        transition={{ delay: BREACH_AT, duration: 1.6, times: [0, 0.15, 1] }}
        aria-hidden
      />
      <div className="pointer-events-none fixed top-0 right-0 z-[46] h-svh w-full md:w-[56vw] md:max-w-[860px]">
        {!reduceMotion && <WallBreach breach={breach} />}
        <motion.aside
          role="dialog"
          aria-modal="true"
          aria-labelledby="grave-title"
          className="pointer-events-auto absolute inset-0 border-l border-[#1c2a55] bg-[linear-gradient(180deg,#0f1a3f_0%,#0a1030_40%,#050818_100%)] shadow-[-40px_0_80px_-20px_rgba(0,0,0,0.9)]"
          initial={{ clipPath: clip.open[0] }}
          animate={{ clipPath: clip.open }}
          exit={{ clipPath: clip.close, transition: { duration: 0.7, times: [0, 0.3, 1], ease: [0.6, 0, 0.8, 0.4] } }}
          transition={{ delay: reduceMotion ? 0 : BREACH_AT, duration: reduceMotion ? 0.01 : BREACH_DURATION, times: [0, 0.35, 0.75, 1], ease: [0.3, 0, 0.2, 1] }}>
          <div className="h-full overflow-y-auto overscroll-contain px-5 pt-16 pb-28 sm:px-[clamp(24px,5.5vw,80px)]">
            {loaded.status === "loaded" ? <GraveBody data={loaded.details} /> : <GraveNotice id={id} state={loaded.status} onClose={onClose} />}
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={() => {
              playWhoosh(0.7);
              onClose();
            }}
            aria-label="Seal the grave"
            className="absolute top-5 right-5 grid size-10 place-items-center rounded-full border border-white/15 bg-white/5 text-white/70 transition-colors hover:border-white/30 hover:text-white focus-visible:outline-2 focus-visible:outline-ember">
            <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
              <path d="m5 5 10 10M15 5 5 15" />
            </svg>
          </button>
        </motion.aside>
      </div>
    </>
  );
}

/**
 * The open grave (side.png). It doesn't slide in: cracks of light spread across the right wall,
 * the wall breaks open along a jagged edge, shards of stone fly into the room, and a laugh rolls
 * out of the dark. Then the grave's story assembles itself, with quests to bring the project back.
 */
export function GravePanel() {
  const { scene, grave: id, closeGrave } = useScene();
  const open = scene === "graveyard" ? id : null;
  return <AnimatePresence>{open && <Panel key={open} id={open} onClose={closeGrave} />}</AnimatePresence>;
}
