"use client";

import { animate, motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import Image from "next/image";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import profileCoverImg from "@/assets/profile-cover.webp";
import { DeleteAccount } from "@/components/profile/delete-account";
import { SignInPrompt } from "@/components/profile/sign-in-prompt";
import { useScene } from "@/components/scene";
import { useSoul } from "@/lib/api/use-soul";
import { AVATARS } from "@/lib/avatars";
import { cn } from "@/lib/cn";
import { PERKS } from "@/lib/perks";
import { earnedPerks, useProgress } from "@/lib/progress";
import { getGrave } from "@/lib/api/graves";
import { toGrave, type Grave } from "@/lib/repos";
import { useGravesStore } from "@/lib/graves-store";
import { SPIRIT_STYLE, spiritFor } from "@/lib/repos";
import { addDays, levelFor } from "../../../shared/progression";
import type { ProfileResponse } from "../../../shared/progression";

const EASE = [0.22, 1, 0.36, 1] as const;

/* ------------------------------------------------------------------ avatar */

/**
 * The big avatar. On arrival it leaves the top bar's pill and flies down into place, growing as it
 * comes (a FLIP from the small avatar's box), then settles with a gold pulse.
 */
function Avatar({ delay, avatarIndex, name }: { delay: number; avatarIndex: number | null; name: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  useLayoutEffect(() => {
    const el = ref.current;
    const source = document.getElementById("topbar-avatar");
    if (!el) return;
    if (!source || reduceMotion) {
      animate(el, { opacity: [0, 1], scale: [0.6, 1] }, { delay, duration: 0.8, ease: EASE });
      return;
    }
    const s = source.getBoundingClientRect();
    const t = el.getBoundingClientRect();
    el.style.opacity = "0";
    const lift = setTimeout(() => {
      source.style.transition = "opacity 0.2s";
      source.style.opacity = "0";
    }, delay * 1000);
    animate(
      el,
      {
        opacity: [1, 1],
        x: [s.left - t.left, 0],
        y: [s.top - t.top, 0],
        scale: [s.width / t.width, 1],
        rotate: [-12, 0],
      },
      { delay, duration: 1.1, ease: [0.65, 0, 0.35, 1] },
    );
    const land = setTimeout(
      () => {
        source.style.transition = "opacity 0.6s";
        source.style.opacity = "1";
      },
      (delay + 1.3) * 1000,
    );
    return () => {
      clearTimeout(lift);
      clearTimeout(land);
      source.style.opacity = "1";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={ref} className="relative size-[120px] shrink-0 sm:size-[166px]" style={{ transformOrigin: "0 0" }}>
      <motion.div
        className="absolute -inset-3 rounded-[30px] bg-[radial-gradient(circle,rgba(255,190,60,0.45),transparent_70%)] blur-md"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1, 0.35] }}
        transition={{ delay: delay + 1.05, duration: 1.4 }}
        aria-hidden
      />
      {avatarIndex === null ? (
        // Nobody to show yet (still asking, or signed out): an empty frame, so the scene never looks broken.
        <div className="absolute inset-0 rounded-[22px] border border-[#2a3566] bg-[#151d45]" aria-hidden />
      ) : (
        <Image src={AVATARS[avatarIndex]} alt={`${name}'s avatar`} fill sizes="166px" unoptimized priority className="rounded-[22px] object-cover" />
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- heatmap */

const LEVEL = ["bg-[#151c40]", "bg-[#ff8904]/25", "bg-[#ff8904]/45", "bg-[#ff8904]/70", "bg-[#ff8904] shadow-[0_0_8px_rgba(255,137,4,0.7)]"];

/** Weekday (0 = Sunday) of a YYYY-MM-DD date. */
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/**
 * "Graveyard shifts": a year of verified quests, one square per night on the soul's own clock, as in the box
 * sketched in profile.png. The squares light up in a wave, like candles being lit down a row of graves.
 */
function Shifts({ start, today, activity }: { start: number; today: string; activity: ProfileResponse["activity"] }) {
  const weeks = 53;
  const days = useMemo(() => {
    const counts = new Map(activity.map((a) => [a.date, a.count]));
    const first = addDays(today, -((weeks - 1) * 7 + weekday(today)));
    return Array.from({ length: weeks * 7 }, (_, i) => {
      const key = addDays(first, i);
      const date = new Date(`${key}T00:00:00Z`);
      const future = key > today;
      return { date, count: future ? -1 : (counts.get(key) ?? 0), isToday: key === today };
    });
  }, [activity, today]);

  const total = days.reduce((n, d) => n + Math.max(0, d.count), 0);
  const months = useMemo(() => {
    const out: Array<{ col: number; label: string }> = [];
    let last = -1;
    let lastCol = -3;
    days.forEach((d, i) => {
      const m = d.date.getUTCMonth();
      if (i % 7 === 0 && m !== last) {
        last = m;
        // Skip a label that would start under 3 columns after the previous one, or they overlap.
        if (i / 7 - lastCol < 3) return;
        out.push({ col: i / 7, label: d.date.toLocaleString("en", { month: "short", timeZone: "UTC" }) });
        lastCol = i / 7;
      }
    });
    return out;
  }, [days]);

  return (
    <motion.section
      className="rounded-[20px] bg-[#19214f] p-6 sm:p-10"
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: start, duration: 0.8, ease: EASE }}
      aria-labelledby="shifts-title">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="shifts-title" className="font-mono text-lg font-medium text-white [-webkit-text-stroke:0.4px_currentColor]">
          Graveyard shifts
        </h2>
        <p className="font-mono text-[13px] text-[#8fa3e8]">{total} quests fixed in the last year</p>
      </div>
      <div className="mt-6 overflow-x-auto pb-2">
        <div className="relative inline-grid grid-flow-col grid-rows-[repeat(7,14px)] gap-[4px] pt-5 pl-8">
          {months.map((m) => (
            <span key={`${m.col}-${m.label}`} className="absolute top-0 font-mono text-[10px] text-white/40" style={{ left: 32 + m.col * 18 }}>
              {m.label}
            </span>
          ))}
          {["Mon", "Wed", "Fri"].map((d, i) => (
            <span key={d} className="absolute left-0 font-mono text-[10px] leading-[14px] text-white/40" style={{ top: 20 + (1 + i * 2) * 18 }}>
              {d}
            </span>
          ))}
          {days.map((d, i) => {
            const count = d.count;
            const level = count < 0 ? -1 : Math.min(4, count);
            const col = Math.floor(i / 7);
            const row = i % 7;
            return (
              <motion.span
                key={i}
                title={
                  count < 0 ? undefined : `${count} quest${count === 1 ? "" : "s"} · ${d.date.toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" })}`
                }
                className={cn("size-3.5 rounded-[3px]", level < 0 ? "bg-transparent" : LEVEL[level], d.isToday && "ring-1 ring-ember")}
                initial={{ opacity: 0, scale: 0.3 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: start + 0.2 + col * 0.014 + row * 0.03, duration: 0.35 }}
              />
            );
          })}
        </div>
      </div>
      <div className="mt-3 flex items-center justify-end gap-1.5 font-mono text-[11px] text-white/40">
        Less
        {LEVEL.map((c, i) => (
          <span key={i} className={cn("size-3 rounded-[3px]", c)} />
        ))}
        More
      </div>
    </motion.section>
  );
}

/* ------------------------------------------------------------------- stats */

function CountUp({ to, delay }: { to: number; delay: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const c = animate(0, to, { delay, duration: 1.2, ease: EASE, onUpdate: (v) => setN(Math.round(v)) });
    return () => c.stop();
  }, [to, delay]);
  return <>{n.toLocaleString()}</>;
}

/* ---------------------------------------------------------------- loading */

/** Stand-ins for the name and handle while we ask GitHub's records who this is. */
function IdentitySkeleton() {
  return (
    <div role="status" aria-label="Summoning your name" className="animate-pulse">
      <div className="h-8 w-56 rounded-md bg-[#19214f]" />
      <div className="mt-3 h-3.5 w-40 rounded bg-[#151d45]" />
    </div>
  );
}

/** A dim shape where the profile will assemble, so the page doesn't jump when the answer arrives. */
function BodySkeleton() {
  return (
    <div className="mt-12 animate-pulse" aria-hidden>
      <div className="h-[280px] rounded-[20px] bg-[#19214f]/60" />
      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[104px] rounded-2xl border border-[#2a3566] bg-[#151d45]/40" />
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- page */

/**
 * The visitor's profile (profile.png). Arriving from the graveyard, the graves sink, the cover
 * lowers like a curtain, the avatar flies out of the top bar into place, and the rest assembles:
 * name, badges, a year of graveyard shifts, stats, perks, and the graves they're tending.
 */
export function Profile({ quick }: { quick: boolean }) {
  const { openGrave, go } = useScene();
  const soul = useSoul();
  const progress = useProgress();
  const [base] = useState(quick ? 0 : 1.0);
  // If we already knew the soul on arrival, the identity assembles in the usual sequence after the
  // cover. If the answer comes later, it assembles straight away instead of waiting for a cover that is long gone.
  const [knewSoul] = useState(soul.status === "signed-in");
  const at = knewSoul ? base : 0;
  const { scrollY } = useScroll();
  const coverY = useTransform(scrollY, [0, 400], [0, 120]);

  const profile = progress.profile;
  const xp = profile?.xp ?? 0;
  const level = profile?.level ?? levelFor(0);
  const toNext = Math.min(1, Math.max(0, (xp - level.floor) / (level.next - level.floor)));
  const earned = earnedPerks(progress);
  const streak = profile?.streak ?? { current: 0, longest: 0, atRisk: false };
  // Graves the soul worked on: from the graveyard already loaded this visit, else asked for once.
  const { byId } = useGravesStore();
  const tendedIds = useMemo(() => (profile?.tending ?? []).map((t) => t.graveId), [profile]);
  const [fetched, setFetched] = useState<Map<string, Grave>>(() => new Map());
  useEffect(() => {
    const missing = tendedIds.filter((id) => !byId.has(id) && !fetched.has(id));
    if (missing.length === 0) return;
    let cancelled = false;
    void Promise.all(missing.map((id) => getGrave(id).then(toGrave, () => null))).then((found) => {
      if (cancelled) return;
      setFetched((prev) => {
        const next = new Map(prev);
        found.forEach((g) => g && next.set(g.id, g));
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [tendedIds, byId, fetched]);
  const tending = (profile?.tending ?? [])
    .map((t) => ({ t, g: byId.get(t.graveId) ?? fetched.get(t.graveId) }))
    .filter((x): x is { t: (typeof x)["t"]; g: Grave } => !!x.g);

  const signedIn = soul.status === "signed-in";
  // What the heading says: the soul's name, a placeholder when nobody is signed in, nothing while we ask.
  const title = soul.status === "signed-in" ? soul.soul.name : soul.status === "signed-out" ? "Nameless soul" : null;

  const chips = [
    {
      label: `${streak.current}-night streak${streak.atRisk ? " · at risk" : ""}`,
      className: "border-[#ff8904] bg-[#ff8904]/15 text-[#ffb15a]",
      icon: "M10 2c1 3 4 4.5 4 8a4 4 0 0 1-8 0c0-1.5.6-2.6 1.5-3.5C8 8 9 7 10 2Z",
    },
    {
      label: `${profile?.gravesRisen ?? 0} resurrected`,
      className: "border-[#1f9d4a] bg-[#1f9d4a]/15 text-[#34c768]",
      icon: "M15.5 10a5.5 5.5 0 1 1-1.6-3.9M15.5 3.5v3h-3",
    },
    {
      label: "read-only GitHub App",
      className: "border-[#1fa39a] bg-[#1fa39a]/15 text-[#3fd1c6]",
      icon: "M10 2.5 4 5v4.5c0 3.6 2.6 6.6 6 8 3.4-1.4 6-4.4 6-8V5Z",
    },
  ];

  return (
    <motion.main className="relative z-10" exit={{ opacity: 0, transition: { delay: 0.3, duration: 0.35 } }}>
      {/* Cover: lowers like a curtain, and drifts slower than the page as you scroll. */}
      <motion.div
        className="relative aspect-[1440/300] w-full overflow-hidden sm:aspect-[1440/223]"
        initial={{ clipPath: "inset(0 0 100% 0)" }}
        animate={{ clipPath: "inset(0 0 0% 0)" }}
        exit={{ clipPath: "inset(0 0 100% 0)", transition: { duration: 0.6, ease: [0.6, 0, 0.8, 0.4] } }}
        transition={{ delay: base, duration: 1.1, ease: [0.65, 0, 0.35, 1] }}>
        <motion.div
          className="absolute inset-x-0 -top-10 -bottom-10"
          style={{ y: coverY }}
          initial={{ scale: 1.15 }}
          animate={{ scale: 1 }}
          transition={{ delay: base, duration: 2.2, ease: EASE }}>
          <Image src={profileCoverImg} alt="" fill sizes="100vw" unoptimized className="object-cover" />
        </motion.div>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-[#040618]/60" aria-hidden />
      </motion.div>

      <div className="px-5 sm:px-10 lg:px-[80px]">
        <div className="relative -mt-[40px] flex flex-col items-start gap-x-6 gap-y-4 sm:-mt-[58px] sm:flex-row sm:flex-wrap sm:items-end">
          <Avatar
            delay={base + 0.25}
            avatarIndex={soul.status === "signed-in" ? soul.soul.avatarIndex : null}
            name={soul.status === "signed-in" ? soul.soul.name : ""}
          />
          <div className="w-full min-w-0 pb-1 sm:w-auto sm:flex-1">
            {title === null ? (
              <IdentitySkeleton />
            ) : (
              <h1 className="flash-text font-mono text-[26px] leading-tight font-medium text-white [-webkit-text-stroke:1px_currentColor] sm:text-[32px]">
                {title.split("").map((ch, i) => (
                  <motion.span
                    key={i}
                    className="inline-block whitespace-pre"
                    initial={{ opacity: 0, y: 18, filter: "blur(6px)" }}
                    animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                    transition={{ delay: at + 0.6 + i * 0.035, duration: 0.5, ease: EASE }}>
                    {ch}
                  </motion.span>
                ))}
              </h1>
            )}
            {title !== null && (
              <motion.p
                className="mt-1 font-mono text-[13px] tracking-wide text-white/60"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: at + 0.85, duration: 0.6 }}>
                {level.rank.toUpperCase()}
                {signedIn && ` · ${soul.soul.login}`}
              </motion.p>
            )}
            {signedIn && (
              <div className="mt-3 flex flex-wrap gap-2">
                {chips.map((c, i) => (
                  <motion.span
                    key={c.label}
                    className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px]", c.className)}
                    initial={{ opacity: 0, scale: 0.6 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: at + 0.95 + i * 0.08, type: "spring", stiffness: 300, damping: 18 }}>
                    <svg
                      viewBox="0 0 20 20"
                      className="size-3"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden>
                      <path d={c.icon} />
                    </svg>
                    {c.label}
                  </motion.span>
                ))}
              </div>
            )}
          </div>

          {/* Earned perks, at a glance. */}
          {signedIn && (
            <motion.div
              className="flex h-14 items-center gap-3 rounded-2xl border border-[#2b3670] bg-[#19214f]/80 px-4"
              initial={{ opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: at + 1.0, duration: 0.7, ease: EASE }}
              aria-label={`${earned.length} perks earned`}>
              {earned.length === 0 && <span className="font-mono text-[11px] text-white/40">No perks yet</span>}
              {PERKS.filter((p) => earned.includes(p.id)).map((p, i) => (
                <motion.span
                  key={p.id}
                  title={p.name}
                  initial={{ scale: 0, rotate: -40 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ delay: at + 1.15 + i * 0.1, type: "spring", stiffness: 280, damping: 14 }}
                  style={{ filter: `drop-shadow(0 0 8px ${p.glow})` }}>
                  <Image src={p.image} alt={p.name} sizes="32px" unoptimized className="h-8 w-auto" />
                </motion.span>
              ))}
            </motion.div>
          )}
        </div>

        {soul.status === "loading" && <BodySkeleton />}
        {soul.status === "signed-out" && <SignInPrompt delay={at + 0.9} error={soul.error === true} />}
        {signedIn && (
          <>
            <div className="mt-12">
              <Shifts start={at + 1.1} today={profile?.today ?? new Date().toISOString().slice(0, 10)} activity={profile?.activity ?? []} />
            </div>

            {/* Stats */}
            <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
              {[
                { label: "Experience", value: xp, suffix: " xp" },
                { label: "Quests fixed", value: profile?.questsFixed ?? 0 },
                { label: "Graves risen", value: profile?.gravesRisen ?? 0 },
              ].map((s, i) => (
                <motion.div
                  key={s.label}
                  className="rounded-2xl border border-[#2a3566] bg-[#151d45]/60 px-5 py-5"
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: at + 1.4 + i * 0.08, duration: 0.6, ease: EASE }}>
                  <p className="font-mono text-xs tracking-wider text-[#8fa3e8] uppercase">{s.label}</p>
                  <p className="mt-2 font-mono text-[28px] leading-none font-medium text-white">
                    <CountUp to={s.value} delay={at + 1.5 + i * 0.08} />
                    {s.suffix && <span className="text-base text-white/50">{s.suffix}</span>}
                  </p>
                </motion.div>
              ))}
              <motion.div
                className="rounded-2xl border border-[#2a3566] bg-[#151d45]/60 px-5 py-5"
                initial={{ opacity: 0, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: at + 1.64, duration: 0.6, ease: EASE }}>
                <p className="font-mono text-xs tracking-wider text-[#8fa3e8] uppercase">Level {level.level}</p>
                <p className="mt-2 text-sm text-white">
                  {level.rank}
                  {level.nextRank && <span className="text-white/40"> → {level.nextRank}</span>}
                </p>
                <p className="mt-1 font-mono text-[11px] text-white/40">
                  {xp.toLocaleString()} / {level.next.toLocaleString()} xp
                </p>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#23263a]">
                  <motion.div
                    className="h-full rounded-full bg-ember shadow-[0_0_10px_rgba(255,137,4,0.6)]"
                    initial={{ width: 0 }}
                    animate={{ width: `${toNext * 100}%` }}
                    transition={{ delay: at + 1.8, duration: 1.2, ease: EASE }}
                  />
                </div>
              </motion.div>
            </div>

            {/* Perks, as in perk_row.png: earned ones glow; locked ones wait in the dark. */}
            <section className="mt-14" aria-labelledby="perks-title">
              <motion.h2
                id="perks-title"
                className="font-mono text-lg font-medium text-white [-webkit-text-stroke:0.4px_currentColor]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: at + 1.6 }}>
                Perks{" "}
                <span className="text-white/40">
                  · {earned.length}/{PERKS.length}
                </span>
              </motion.h2>
              <div className="mt-5 rounded-[32px] bg-[#19214f] p-4 sm:p-8">
                <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
                  {PERKS.map((p, i) => {
                    const has = earned.includes(p.id);
                    return (
                      <motion.li
                        key={p.id}
                        className={cn("group relative flex flex-col items-center rounded-[24px] bg-[#1b2459] px-4 pt-7 pb-6 text-center", !has && "opacity-70")}
                        style={{ transformPerspective: 800 }}
                        initial={{ opacity: 0, rotateY: 90 }}
                        animate={{ opacity: has ? 1 : 0.7, rotateY: 0 }}
                        transition={{ delay: at + 1.7 + i * 0.09, duration: 0.7, ease: EASE }}
                        whileHover={{ y: -4 }}>
                        <div className="relative grid h-24 place-items-center">
                          <Image
                            src={p.image}
                            alt=""
                            sizes="96px"
                            unoptimized
                            className={cn("h-24 w-auto transition-[filter] duration-500", has ? "group-hover:scale-105" : "brightness-[0.35] grayscale")}
                            style={has ? { filter: `drop-shadow(0 0 18px ${p.glow})` } : undefined}
                          />
                          {!has && (
                            <svg viewBox="0 0 24 24" className="absolute size-6 text-white/60" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
                              <rect x="5" y="10.5" width="14" height="10" rx="2" />
                              <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
                            </svg>
                          )}
                        </div>
                        <p className="mt-4 font-mono text-[15px] font-medium text-white [-webkit-text-stroke:0.4px_currentColor]">{p.name}</p>
                        <p className="mt-1 font-mono text-xs leading-snug text-white/70">{p.how}</p>
                        {has && (
                          <span className="mt-3 rounded-full bg-[#34c768]/15 px-2 py-0.5 font-mono text-[10px] tracking-wider text-[#34c768] uppercase">
                            Earned
                          </span>
                        )}
                      </motion.li>
                    );
                  })}
                </ul>
              </div>
            </section>

            {/* The graves this soul is tending. */}
            <section className="mt-14" aria-labelledby="tending-title">
              <motion.h2
                id="tending-title"
                className="font-mono text-lg font-medium text-white [-webkit-text-stroke:0.4px_currentColor]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: at + 1.9 }}>
                Graves you&apos;re tending
              </motion.h2>
              <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: at + 2, duration: 0.6, ease: EASE }}>
                {tending.length === 0 ? (
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-dashed border-white/15 px-6 py-6">
                    <p className="text-[15px] text-white/60">No candles lit yet. Open a grave and fix a quest to begin.</p>
                    <button
                      type="button"
                      onClick={() => go("graveyard")}
                      className="rounded-full bg-ember px-5 py-2.5 text-sm font-medium text-white shadow-[0_8px_24px_-10px_rgba(255,137,4,0.9)]">
                      Walk the graveyard
                    </button>
                  </div>
                ) : (
                  <ul className="mt-5 grid gap-3 md:grid-cols-2">
                    {tending.map(({ t, g }) => {
                      const risen = t.risen;
                      const taken = t.verified + t.inProgress;
                      const spirit = SPIRIT_STYLE[spiritFor(g, risen)];
                      return (
                        <li key={g.id}>
                          <button
                            type="button"
                            onClick={() => openGrave(g.id)}
                            className="flex w-full items-center gap-4 rounded-2xl border border-[#2a3566] bg-[#151d45]/60 px-5 py-4 text-left transition-colors hover:border-ember/50">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-mono text-[15px] font-medium text-white">{g.name}</span>
                              <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[#23263a]">
                                <span
                                  className={cn("block h-full rounded-full", risen ? "bg-[#34c768]" : "bg-ember")}
                                  style={{ width: `${risen ? 100 : taken === 0 ? 0 : Math.round((t.verified / taken) * 100)}%` }}
                                />
                              </span>
                            </span>
                            <span className={cn("rounded-full px-3 py-1 font-mono text-[11px]", spirit.className)}>
                              {risen ? "RISEN" : `${t.verified}/${taken} verified`}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </motion.div>
            </section>

            <DeleteAccount login={soul.soul.login} />
          </>
        )}
      </div>
    </motion.main>
  );
}
